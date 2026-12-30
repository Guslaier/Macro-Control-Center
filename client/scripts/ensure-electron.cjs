// Runs before the app starts. Electron's own installer can leave a half-empty folder behind
// (seen with Node 26), and then the app cannot open. This finishes the job.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const electronDir = path.dirname(require.resolve('electron/package.json'));
const distDir = path.join(electronDir, 'dist');
const { version } = require(path.join(electronDir, 'package.json'));

function isInstalled() {
  try {
    const exe = fs.readFileSync(path.join(electronDir, 'path.txt'), 'utf8');
    return fs.existsSync(path.join(distDir, exe)) &&
      fs.readFileSync(path.join(distDir, 'version'), 'utf8').trim().replace(/^v/, '') === version;
  } catch (e) {
    return false;
  }
}

async function main() {
  if (isInstalled()) return;
  console.log(`Electron ${version} is not fully installed. Repairing...`);

  if (process.platform !== 'win32') {
    execFileSync(process.execPath, [path.join(electronDir, 'install.js')], { stdio: 'inherit' });
  } else {
    // Uses the copy already downloaded if there is one, and checks its checksum either way
    const { downloadArtifact } = require(require.resolve('@electron/get', { paths: [electronDir] }));
    const zip = await downloadArtifact({
      version,
      artifactName: 'electron',
      platform: process.platform,
      arch: process.arch,
      checksums: require(path.join(electronDir, 'checksums.json'))
    });
    fs.mkdirSync(distDir, { recursive: true });
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', distDir], { stdio: 'inherit' });
    fs.writeFileSync(path.join(electronDir, 'path.txt'), 'electron.exe');
  }

  if (!isInstalled()) throw new Error('Electron is still incomplete. Delete client/node_modules and install again.');
  console.log('Electron is ready.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
