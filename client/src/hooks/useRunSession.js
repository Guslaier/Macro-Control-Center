import { useEffect, useRef, useState } from 'react';

const ACTIVE = ['run', 'pause'];

/** Pure bookkeeping for one macro run, driven by telemetry. Paused time does not count. */
export function createRunSession() {
  let state = 'idle';
  let runStartedAt = null;
  let activeMs = 0;
  let loops = 0;

  return {
    update(nextState, loop, now) {
      const wasActive = ACTIVE.includes(state);
      const isActive = ACTIVE.includes(nextState);
      if (!wasActive && isActive) {
        activeMs = 0;
        loops = 0;
      }
      if (state === 'run' && nextState !== 'run') {
        activeMs += now - runStartedAt;
        runStartedAt = null;
      }
      if (state !== 'run' && nextState === 'run') runStartedAt = now;
      // The board clears its counter when it falls back to idle. Keep the last real number.
      if (isActive || loop > loops) loops = loop;
      state = nextState;
    },
    read(now) {
      const elapsedMs = activeMs + (runStartedAt === null ? 0 : now - runStartedAt);
      return {
        elapsedMs,
        loops,
        loopsPerMinute: loops > 0 && elapsedMs > 0 ? loops / (elapsedMs / 60000) : 0,
        isActive: ACTIVE.includes(state)
      };
    }
  };
}

export function useRunSession(telemetry) {
  const sessionRef = useRef(null);
  if (!sessionRef.current) sessionRef.current = createRunSession();
  const [stats, setStats] = useState(() => sessionRef.current.read(Date.now()));

  useEffect(() => {
    sessionRef.current.update(telemetry.state, telemetry.loop || 0, Date.now());
    setStats(sessionRef.current.read(Date.now()));
  }, [telemetry.state, telemetry.loop]);

  useEffect(() => {
    if (telemetry.state !== 'run') return undefined;
    const timer = setInterval(() => setStats(sessionRef.current.read(Date.now())), 500);
    return () => clearInterval(timer);
  }, [telemetry.state]);

  return stats;
}
