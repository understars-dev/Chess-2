// Authoritative clock state, shared by Node and the Cloudflare room.
function seconds(value, fallback, max) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(max, value)) : fallback;
}
function createClock(control, now = Date.now()) {
  const base = seconds(control?.base, 600, 10800);
  const increment = seconds(control?.increment, 0, 60);
  return { base, increment, w: base * 1000, b: base * 1000,
    stamp: now, first: { w: false, b: false }, running: false, flagged: null };
}
// Only White (the room creator) can make a pre-match change. The move history,
// not whether a timer is running, locks the control even in untimed games.
function configureClock(state,color,control,now=Date.now()) {
  if(color!=="w"||!Array.isArray(state.history)||state.history.length!==0)return null;
  if(typeof control?.base!=="number"||!Number.isFinite(control.base)||control.base<0||control.base>10800||
     typeof control?.increment!=="number"||!Number.isFinite(control.increment)||control.increment<0||control.increment>60)return null;
  return createClock(control,now);
}
// Returns a non-mutating view at the supplied time. Only the server can flag a player.
function snapshot(clock, turn, now = Date.now()) {
  const view = { ...clock, first: { ...clock.first } };
  if (view.running && view.base > 0) {
    view[turn] = Math.max(0, view[turn] - Math.max(0, now - view.stamp));
  }
  view.stamp = now;
  return view;
}
function expire(clock, turn, now = Date.now()) {
  if (clock.flagged || !clock.running || !clock.base) return false;
  if (snapshot(clock, turn, now)[turn] > 0) return false;
  clock[turn] = 0;
  clock.stamp = now;
  clock.flagged = turn;
  clock.running = false;
  return true;
}
function afterMove(clock, color, over, now = Date.now()) {
  if (!clock.base || clock.flagged) return;
  if (clock.running) clock[color] = snapshot(clock, color, now)[color];
  clock.first[color] = true;
  // Match the existing rules: clock starts after both opening moves.
  clock.running = clock.first.w && clock.first.b;
  if (clock.running) clock[color] += clock.increment * 1000;
  clock.stamp = now;
  if (over) clock.running = false;
}
function deadline(clock, turn) {
  return clock.running && clock.base > 0 && !clock.flagged ? clock.stamp + clock[turn] : null;
}
module.exports = { createClock, configureClock, snapshot, expire, afterMove, deadline };
