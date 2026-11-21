import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { trace } from '@opentelemetry/api';

const VALID_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

export const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const incomingId = (req.header('X-Request-Id') || req.header('x-request-id') || '').trim();
  const requestId = VALID_REQUEST_ID_REGEX.test(incomingId) ? incomingId : uuidv4();

  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);

  const activeSpan = trace.getActiveSpan();
  if (activeSpan) {
    activeSpan.setAttribute('http.request_id', requestId);
  }

  next();
};
