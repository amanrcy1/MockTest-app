import { memo, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { formatTime } from '../../utils/testUtils';

/**
 * Derive remaining whole seconds from a server-provided ISO timestamp or epoch ms.
 */
export const computeRemainingSeconds = (expiresAt, fallbackSeconds = 0) => {
  if (!expiresAt) {
    return Math.max(0, Number(fallbackSeconds || 0));
  }
  const expiryMs =
    typeof expiresAt === 'number' ? expiresAt : new Date(expiresAt).getTime();
  if (!Number.isFinite(expiryMs)) {
    return Math.max(0, Number(fallbackSeconds || 0));
  }
  return Math.max(0, Math.floor((expiryMs - Date.now()) / 1000));
};

/**
 * Internal hook keeping per-second countdown ticks local to clock components.
 */
export const useCountdownDisplay = ({ expiresAt, timeRemaining, paused = false, onExpire }) => {
  const isDerived = expiresAt !== undefined && expiresAt !== null;
  const [derivedSeconds, setDerivedSeconds] = useState(() =>
    isDerived ? computeRemainingSeconds(expiresAt) : Math.max(0, Number(timeRemaining || 0))
  );
  const onExpireRef = useRef(onExpire);
  const expiredForTargetRef = useRef(null);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (!isDerived) {
      return undefined;
    }

    const syncClock = () => {
      const next = computeRemainingSeconds(expiresAt);
      setDerivedSeconds(next);
      if (next <= 0 && !paused && expiredForTargetRef.current !== expiresAt) {
        expiredForTargetRef.current = expiresAt;
        if (onExpireRef.current) {
          setTimeout(() => onExpireRef.current?.(), 0);
        }
      }
      return next;
    };

    const initial = syncClock();
    if (paused || initial <= 0) {
      return undefined;
    }

    const intervalId = setInterval(() => {
      const next = syncClock();
      if (next <= 0) {
        clearInterval(intervalId);
      }
    }, 1000);

    return () => clearInterval(intervalId);
  }, [expiresAt, isDerived, paused]);

  return isDerived ? derivedSeconds : Math.max(0, Number(timeRemaining || 0));
};

/**
 * Lightweight self-ticking text countdown for headers without re-rendering parent test pages.
 */
export const CountdownText = memo(
  ({
    expiresAt,
    timeRemaining = 0,
    paused = false,
    onExpire,
    warningThreshold = 300,
    criticalThreshold = 60,
    className = '',
    normalClassName = 'text-blue-600',
    warningClassName = 'text-orange-500',
    criticalClassName = 'text-red-600 animate-pulse',
  }) => {
    const remaining = useCountdownDisplay({ expiresAt, timeRemaining, paused, onExpire });
    const isCritical = remaining > 0 && remaining <= criticalThreshold;
    const isWarning = !isCritical && remaining > 0 && remaining <= warningThreshold;

    const statusClass = isCritical
      ? criticalClassName
      : isWarning
        ? warningClassName
        : normalClassName;

    return <span className={`${className} ${statusClass}`.trim()}>{formatTime(remaining)}</span>;
  }
);

CountdownText.displayName = 'CountdownText';

CountdownText.propTypes = {
  expiresAt: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  timeRemaining: PropTypes.number,
  paused: PropTypes.bool,
  onExpire: PropTypes.func,
  warningThreshold: PropTypes.number,
  criticalThreshold: PropTypes.number,
  className: PropTypes.string,
  normalClassName: PropTypes.string,
  warningClassName: PropTypes.string,
  criticalClassName: PropTypes.string,
};

/**
 * Reusable Timer display component.
 * Supports controlled `timeRemaining` OR self-ticking `expiresAt` mode.
 */
const Timer = memo(
  ({
    timeRemaining,
    expiresAt,
    paused = false,
    onExpire,
    label = 'Time Remaining',
    warningThreshold = 300, // 5 minutes
    criticalThreshold = 60, // 1 minute
    size = 'md',
    showIcon = false,
  }) => {
    const remaining = useCountdownDisplay({ expiresAt, timeRemaining, paused, onExpire });
    const isWarning = remaining > 0 && remaining <= warningThreshold;
    const isCritical = remaining > 0 && remaining <= criticalThreshold;

    const sizeClasses = {
      sm: 'text-lg',
      md: 'text-2xl',
      lg: 'text-3xl',
      xl: 'text-4xl',
    };

    const colorClass = isCritical
      ? 'text-red-600'
      : isWarning
        ? 'text-orange-500'
        : 'text-blue-600';

    return (
      <div
        className="text-center"
        role="timer"
        aria-live="polite"
        aria-label={`${label}: ${formatTime(remaining)}`}
      >
        {label && <p className="text-sm text-gray-600 dark:text-gray-400">{label}</p>}
        <div
          className={`font-bold ${sizeClasses[size]} ${colorClass} ${isCritical ? 'animate-pulse' : ''}`}
        >
          {showIcon && (
            <svg
              className="w-5 h-5 inline-block mr-1"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
          )}
          {formatTime(remaining)}
        </div>
      </div>
    );
  }
);

Timer.displayName = 'Timer';

Timer.propTypes = {
  timeRemaining: PropTypes.number,
  expiresAt: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  paused: PropTypes.bool,
  onExpire: PropTypes.func,
  label: PropTypes.string,
  warningThreshold: PropTypes.number,
  criticalThreshold: PropTypes.number,
  size: PropTypes.oneOf(['sm', 'md', 'lg', 'xl']),
  showIcon: PropTypes.bool,
};

export default Timer;
