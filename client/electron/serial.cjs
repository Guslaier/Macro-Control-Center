// Owns the one serial port the app talks to. Every open/close goes through a queue, so a
// reconnect can never race with a close that is still in progress ("Access denied").
const { SerialPort, ReadlineParser } = require('serialport');

const BAUD_RATE = 115200;
const ESPRESSIF_VID = '303a';
const DRAIN_TIMEOUT_MS = 400;
const CLOSE_TIMEOUT_MS = 1500;

// Resolves when `start(done)` calls done, or after `ms` if the driver never answers
function withTimeout(ms, start) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    start(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

class SerialLink {
  constructor({ onData, onStatus }) {
    this.onData = onData;
    this.onStatus = onStatus;
    this.port = null;
    this.queue = Promise.resolve();
  }

  get isOpen() {
    return !!(this.port && this.port.isOpen);
  }

  enqueue(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  connect(portPath) {
    return this.enqueue(async () => {
      if (this.isOpen && this.port.path === portPath) {
        return { success: true, port: portPath, alreadyOpen: true };
      }
      await this.closeCurrent();

      console.log(`[Serial] Connecting to ${portPath} @ ${BAUD_RATE} baud`);
      // On ESP32 boards with a USB chip the DTR line also pulls down the line of the BOOT button.
      // Windows switches DTR on when a port opens, and then the board cannot notice that button any
      // more: the emergency stop would be dead. hupcl: false keeps DTR off. Boards with native USB
      // are not wired like that, and some of them only send while DTR is on.
      const info = (await listPorts()).find((p) => p.name === portPath);
      const isNativeUsb = (info?.vendorId || '').toLowerCase() === ESPRESSIF_VID;
      const port = new SerialPort({ path: portPath, baudRate: BAUD_RATE, autoOpen: false, hupcl: isNativeUsb });
      try {
        await new Promise((resolve, reject) => port.open((err) => (err ? reject(err) : resolve())));
      } catch (err) {
        console.warn(`[Serial] Could not open ${portPath}: ${err.message}`);
        return { success: false, error: err.message };
      }

      this.port = port;
      port.pipe(new ReadlineParser({ delimiter: '\n' })).on('data', (line) => {
        const clean = line.toString().trim();
        if (clean && this.port === port) this.onData(clean);
      });

      port.on('error', (err) => {
        console.error('[Serial] Port error:', err.message);
        if (!port.isOpen) this.handleLost(port, err);
      });
      port.on('close', (err) => this.handleLost(port, err));

      this.onStatus({ connected: true, port: portPath });
      return { success: true, port: portPath };
    });
  }

  // The port went away without us asking (cable pulled, driver reset)
  handleLost(port, err) {
    if (this.port !== port) return;
    this.port = null;
    console.log('[Serial] Port lost');
    this.onStatus({ connected: false, manual: false, error: err ? err.message : undefined });
  }

  disconnect() {
    return this.enqueue(() => this.closeCurrent());
  }

  async closeCurrent() {
    const port = this.port;
    if (!port) return;
    this.port = null; // from here on its 'close' event is expected, not a lost link

    if (port.isOpen) {
      // Make sure STOP really leaves the PC before the port is closed
      try {
        port.write('CMD:STOP\n');
        await withTimeout(DRAIN_TIMEOUT_MS, (done) => port.drain(done));
      } catch (e) {}
      await withTimeout(CLOSE_TIMEOUT_MS, (done) => {
        try { port.close(done); } catch (e) { done(); }
      });
    }
    this.onStatus({ connected: false, manual: true });
  }

  send(packet) {
    if (!this.isOpen) {
      return Promise.resolve({ success: false, error: 'Serial port is not open' });
    }
    return new Promise((resolve) => {
      this.port.write(packet, (err) => {
        resolve(err ? { success: false, error: err.message } : { success: true });
      });
    });
  }

  // Straight to the board without waiting for the UI: kill switch, UI crash, UI freeze
  stopNow() {
    if (!this.isOpen) return false;
    try {
      this.port.write('CMD:STOP\n');
      return true;
    } catch (e) {
      return false;
    }
  }
}

function describePort(p) {
  const vid = (p.vendorId || '').toLowerCase();
  const info = [vid, p.productId, p.manufacturer, p.friendlyName, p.pnpId].join(' ').toLowerCase();

  const isBluetooth = /bluetooth|bthenum|bthmodem/.test(info);
  const isEspressif = vid === ESPRESSIF_VID || /espressif|esp32/.test(info);
  const isCh340 = vid === '1a86' || /ch34[01]|qinheng/.test(info);
  const isCp210x = vid === '10c4' || /cp210|silicon labs/.test(info);
  const isFtdi = vid === '0403' || /ftdi/.test(info);
  const isUsb = !isBluetooth && !!(p.vendorId || p.productId || /usb/.test(info) || isEspressif || isCh340 || isCp210x || isFtdi);

  let badge = 'Standard Port';
  if (isBluetooth) badge = 'Bluetooth Serial Link';
  else if (isEspressif) badge = 'ESP32 Native USB';
  else if (isCp210x) badge = 'CP210x (ESP32 Bridge)';
  else if (isCh340) badge = 'CH340 (ESP32 Bridge)';
  else if (isFtdi) badge = 'FTDI Serial';
  else if (isUsb) badge = 'USB Serial Device';

  return {
    name: p.path,
    manufacturer: p.manufacturer || 'Serial Port',
    friendlyName: p.friendlyName || p.path,
    vendorId: p.vendorId,
    productId: p.productId,
    pnpId: p.pnpId,
    isUsb,
    isBluetooth,
    // Only chips that ESP32 boards really use. The app connects to these by itself, so an
    // unknown USB device must be picked by hand.
    isRecommended: !isBluetooth && (isEspressif || isCp210x || isCh340 || isFtdi),
    badge
  };
}

async function listPorts() {
  try {
    const list = await SerialPort.list();
    return list.map(describePort).sort((a, b) =>
      (b.isRecommended - a.isRecommended) ||
      (b.isUsb - a.isUsb) ||
      a.name.localeCompare(b.name, undefined, { numeric: true }));
  } catch (err) {
    console.error('[Serial] list error:', err.message);
    return [];
  }
}

module.exports = { SerialLink, listPorts, describePort };
