import { getServiceToken, clearServiceTokenCache } from '../../src/clients/serviceToken';
import { config } from '../../src/config/env';

describe('ServiceToken - OAuth2 Client Credentials (Keycloak M2M)', () => {
  const originalFetch = global.fetch;
  const originalSecret = config.keycloak.clientSecret;
  const originalNodeEnv = config.nodeEnv;

  beforeEach(() => {
    clearServiceTokenCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    config.keycloak.clientSecret = originalSecret;
    config.nodeEnv = originalNodeEnv;
    clearServiceTokenCache();
    jest.restoreAllMocks();
  });

  it('debe solicitar y cachear un token de Keycloak usando grant_type=client_credentials', async () => {
    config.keycloak.clientSecret = 'test-client-secret-m2m';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'keycloak-rs256-m2m-token',
        expires_in: 300
      })
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const token1 = await getServiceToken();
    const token2 = await getServiceToken();

    expect(token1).toBe('keycloak-rs256-m2m-token');
    expect(token2).toBe('keycloak-rs256-m2m-token');
    // Debe haber llamado a Keycloak solo 1 vez gracias al caché
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(config.keycloak.tokenUri);
    expect(init.method).toBe('POST');
    expect(init.body).toContain('grant_type=client_credentials');
    expect(init.body).toContain(`client_id=${config.keycloak.clientId}`);
    expect(init.body).toContain('client_secret=test-client-secret-m2m');
  });

  it('debe usar fallback local si no hay clientSecret configurado en test/dev', async () => {
    config.keycloak.clientSecret = '';
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const token = await getServiceToken();
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('debe lanzar error en producción si Keycloak no responde', async () => {
    config.keycloak.clientSecret = 'prod-secret';
    config.nodeEnv = 'production';
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;

    await expect(getServiceToken()).rejects.toThrow(/No se pudo obtener token M2M de Keycloak/);
  });
});
