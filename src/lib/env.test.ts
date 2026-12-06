/**
 * `env` is parsed once, when the module loads, so each case loads a fresh copy
 * with its own `process.env`.
 */
function loadEnv(vars: Record<string, string>) {
  const original = process.env
  process.env = {
    ...original,
    POSTGRES_URL_NON_POOLING: 'postgresql://localhost/spliit',
    POSTGRES_PRISMA_URL: 'postgresql://localhost/spliit',
    ANALYTICS_PROVIDER: '',
    ...vars,
  }
  try {
    let env: typeof import('./env').env | undefined
    jest.isolateModules(() => {
      env = require('./env').env
    })
    return env!
  } finally {
    process.env = original
  }
}

describe('ANALYTICS_PROVIDER', () => {
  it('is disabled when unset or blank', () => {
    expect(loadEnv({}).ANALYTICS_PROVIDER).toEqual([])
    expect(loadEnv({ ANALYTICS_PROVIDER: '  ' }).ANALYTICS_PROVIDER).toEqual([])
  })

  it('accepts a single provider', () => {
    expect(
      loadEnv({ ANALYTICS_PROVIDER: 'console' }).ANALYTICS_PROVIDER,
    ).toEqual(['console'])
  })

  it('accepts several, comma-separated, in order and without repeats', () => {
    expect(
      loadEnv({
        ANALYTICS_PROVIDER: ' plausible, console ,plausible, ',
        PLAUSIBLE_DOMAIN: 'example.com',
      }).ANALYTICS_PROVIDER,
    ).toEqual(['plausible', 'console'])
  })

  it('rejects an unknown provider', () => {
    expect(() => loadEnv({ ANALYTICS_PROVIDER: 'console,nope' })).toThrow()
  })

  it('requires each listed provider’s own variables', () => {
    expect(() => loadEnv({ ANALYTICS_PROVIDER: 'plausible' })).toThrow(
      /PLAUSIBLE_DOMAIN/,
    )
    expect(() =>
      loadEnv({ ANALYTICS_PROVIDER: 'umami', PLAUSIBLE_DOMAIN: 'example.com' }),
    ).toThrow(/UMAMI_WEBSITE_ID/)
    expect(() =>
      loadEnv({
        ANALYTICS_PROVIDER: 'plausible,umami',
        PLAUSIBLE_DOMAIN: 'example.com',
        UMAMI_WEBSITE_ID: 'website-id',
      }),
    ).not.toThrow()
  })
})

describe('ENABLE_GROUP_DELETION', () => {
  it('is disabled by default', () => {
    expect(
      loadEnv({ ENABLE_GROUP_DELETION: '', CRON_SECRET: '' })
        .ENABLE_GROUP_DELETION,
    ).toBe(false)
  })

  it('requires CRON_SECRET, as groups are only purged by the cron job', () => {
    expect(() =>
      loadEnv({ ENABLE_GROUP_DELETION: 'true', CRON_SECRET: '' }),
    ).toThrow(/CRON_SECRET/)
    expect(
      loadEnv({ ENABLE_GROUP_DELETION: 'true', CRON_SECRET: 's3cret' })
        .ENABLE_GROUP_DELETION,
    ).toBe(true)
  })
})

describe('OLLAMA_RECEIPT_TIMEOUT_SECONDS', () => {
  it('accepts a ten-minute timeout for queued scans', () => {
    expect(
      loadEnv({ OLLAMA_RECEIPT_TIMEOUT_SECONDS: '600' })
        .OLLAMA_RECEIPT_TIMEOUT_SECONDS,
    ).toBe(600)
  })

  it('rejects a timeout above the supported limit', () => {
    expect(() => loadEnv({ OLLAMA_RECEIPT_TIMEOUT_SECONDS: '601' })).toThrow(
      /OLLAMA_RECEIPT_TIMEOUT_SECONDS/,
    )
  })
})

it('requires both Ollama models when receipt scanning is enabled', () => {
  const config = {
    ENABLE_RECEIPT_EXTRACT: 'true',
    OLLAMA_BASE_URL: 'https://ollama.example.com',
    OLLAMA_RECEIPT_MODEL: 'formatter',
  }
  expect(() => loadEnv({ ...config, OLLAMA_RECEIPT_OCR_MODEL: '' })).toThrow(
    /Receipt scanning requires/,
  )
  expect(() =>
    loadEnv({ ...config, OLLAMA_RECEIPT_OCR_MODEL: 'glm-ocr' }),
  ).not.toThrow()
})

it('preserves the literal admin password from the environment', () => {
  const password = '  Long password # & ü  '
  expect(
    loadEnv({
      BASE_URL: 'https://spliit.example.com',
      SPLIIT_ADMIN_PASSWORD: password,
    }).SPLIIT_ADMIN_PASSWORD,
  ).toBe(password)
})

it('requires protected transport for a remote Ollama server', () => {
  const config = {
    ENABLE_RECEIPT_EXTRACT: 'true',
    OLLAMA_RECEIPT_MODEL: 'formatter',
    OLLAMA_RECEIPT_OCR_MODEL: 'glm-ocr',
    OLLAMA_BASE_URL: 'http://ollama.example.com:11434',
    OLLAMA_ALLOW_INSECURE_TRANSPORT: 'false',
  }
  expect(() => loadEnv(config)).toThrow(/Remote Ollama requires HTTPS/)
  expect(() =>
    loadEnv({ ...config, OLLAMA_ALLOW_INSECURE_TRANSPORT: 'true' }),
  ).not.toThrow()
  expect(() =>
    loadEnv({ ...config, OLLAMA_BASE_URL: 'http://127.0.0.1:11434' }),
  ).not.toThrow()
})
