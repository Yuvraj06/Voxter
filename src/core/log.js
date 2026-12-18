/** Plain lines with a time. Never pass message text here: logs end up in the system journal. */
export function log(...parts) {
  console.log(new Date().toLocaleString('en-IN', { hour12: false }), ...parts)
}
