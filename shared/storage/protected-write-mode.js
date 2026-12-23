// Server-side policy. No I/O, no implicit test or preview bypass.
// Release A pins this source constant to false; Release B permits explicit activation.
const RELEASE_ALLOWS_PROTECTED_WRITES = true;
export function protectedWriteMode(env = process.env) {
  return RELEASE_ALLOWS_PROTECTED_WRITES && env.AJSEE_PROTECTED_WRITE_MODE === 'active' ? 'active' : 'hold';
}
export function protectedWritesAllowed(env = process.env) {
  return protectedWriteMode(env) === 'active';
}
