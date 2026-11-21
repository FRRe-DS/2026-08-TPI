import jwt from 'jsonwebtoken';
import { config } from '../config/env';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedServiceToken: CachedToken | null = null;

/**
 * Limpia el caché en memoria del token M2M (útil en tests).
 */
export const clearServiceTokenCache = (): void => {
  cachedServiceToken = null;
};

/**
 * Genera token local de respaldo para entornos de prueba sin credenciales de Keycloak.
 */
const buildLocalFallbackToken = (): string => {
  if (!config.jwt.secret) {
    return 'local-dev-service-token';
  }
  return jwt.sign(
    {
      iss: config.jwt.issuer,
      aud: config.jwt.audience,
      sub: 'm9-reservas',
      roles: ['reservas-be', 'SERVICIO']
    },
    config.jwt.secret,
    { algorithm: 'HS256', expiresIn: '1h' as any }
  );
};

/**
 * Obtiene un token JWT M2M de Keycloak mediante OAuth2 Client Credentials (RNF-12),
 * con caché en memoria hasta 30s antes de expirar y fallback seguro si no hay secreto configurado.
 */
export const getServiceToken = async (): Promise<string> => {
  const now = Date.now();
  if (cachedServiceToken && cachedServiceToken.expiresAtMs > now) {
    return cachedServiceToken.accessToken;
  }

  // Si no hay clientSecret configurado (ej. tests unitarios aislados o dev local), usar fallback
  if (!config.keycloak.clientSecret || !config.keycloak.tokenUri) {
    return buildLocalFallbackToken();
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);

  try {
    const params = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.keycloak.clientId,
      client_secret: config.keycloak.clientSecret
    });

    const response = await fetch(config.keycloak.tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: params.toString(),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Keycloak token endpoint respondió HTTP ${response.status}`);
    }

    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) {
      throw new Error('Respuesta de Keycloak sin access_token');
    }

    const expiresInSec = typeof body.expires_in === 'number' && body.expires_in > 60 ? body.expires_in - 30 : 30;
    cachedServiceToken = {
      accessToken: body.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000
    };

    return body.access_token;
  } catch (err) {
    if (config.nodeEnv === 'production') {
      throw new Error(`No se pudo obtener token M2M de Keycloak: ${(err as Error).message}`);
    }
    return buildLocalFallbackToken();
  } finally {
    clearTimeout(timeoutId);
  }
};
