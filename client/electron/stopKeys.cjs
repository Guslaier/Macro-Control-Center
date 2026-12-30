// Windows only reports a shortcut when exactly its own modifiers are down. While the board holds Ctrl,
// pressing F8 arrives as Ctrl+F8 and the emergency stop would not be heard. So while the board is
// active, the stop key is also registered together with every other combination of modifiers.
const MODIFIERS = ['CommandOrControl', 'Alt', 'Shift', 'Super'];

const split = (accelerator) => {
  const parts = accelerator.split('+').map((p) => p.trim()).filter(Boolean);
  return { mods: parts.slice(0, -1).map((m) => m.toLowerCase()), key: parts.at(-1) };
};
const idOf = (accelerator) => {
  const { mods, key } = split(accelerator);
  return [...mods.sort(), key.toLowerCase()].join('+');
};

/** All accelerators that also have to stop, without the ones that already mean something else */
function stopVariants(accelerator, others = []) {
  if (!accelerator) return [];
  const { mods, key } = split(accelerator);
  const free = MODIFIERS.filter((m) => !mods.includes(m.toLowerCase()));
  const own = MODIFIERS.filter((m) => mods.includes(m.toLowerCase()));
  const taken = new Set(others.filter(Boolean).map(idOf));
  const variants = [];
  for (let bits = 1; bits < 1 << free.length; bits++) {
    const variant = [...own, ...free.filter((_, i) => bits & (1 << i)), key].join('+');
    if (!taken.has(idOf(variant))) variants.push(variant);
  }
  return variants;
}

module.exports = { stopVariants };
