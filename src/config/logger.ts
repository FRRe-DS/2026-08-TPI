import { config } from './env';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogContext {
  requestId?: string;
  reservaId?: string;
  [key: string]: unknown;
}

const emitLog = (level: LogLevel, message: string, context?: LogContext): void => {
  // En tests silenciamos info/warn para evitar ruido y logs post-test en Jest
  if (config.nodeEnv === 'test' && level !== 'error') {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'm9-reservas-viajes',
    message,
    ...(context || {})
  };

  const serialized = JSON.stringify(entry);
  if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
};

export const logger = {
  info: (message: string, context?: LogContext): void => emitLog('info', message, context),
  warn: (message: string, context?: LogContext): void => emitLog('warn', message, context),
  error: (message: string, context?: LogContext): void => emitLog('error', message, context)
};
