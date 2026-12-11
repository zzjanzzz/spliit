import { MAX_ADMIN_PASSWORD_BYTES } from '@/lib/admin-password'
import { MAX_DOCUMENT_SIDE } from '@/lib/expense-document-url'
import { z, ZodIssueCode } from 'zod'

const interpretEnvVarAsBool = (val: unknown): boolean => {
  if (typeof val !== 'string') return false
  // .trim() guards against trailing whitespace such as the CR from a CRLF
  // (Windows) .env file, which would otherwise make "true\r" !== "true".
  return ['true', 'yes', '1', 'on'].includes(val.trim().toLowerCase())
}

/**
 * Treats blank environment variables as unset for optional settings such as URLs.
 */
const interpretBlankEnvVarAsUndefined = (val: unknown): unknown =>
  typeof val === 'string' && val.trim() === '' ? undefined : val

const envSchema = z
  .object({
    POSTGRES_URL_NON_POOLING: z.string().url(),
    POSTGRES_PRISMA_URL: z.string().url(),
    // Runtime override for the public base URL. Takes precedence over
    // NEXT_PUBLIC_BASE_URL, which is baked in at build time.
    BASE_URL: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().url().optional(),
    ),
    NEXT_PUBLIC_BASE_URL: z
      .string()
      .optional()
      .default(
        process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : 'http://localhost:3000',
      ),
    SPLIIT_ADMIN_USERNAME: z.string().trim().min(1).max(64).default('admin'),
    SPLIIT_ADMIN_CLIENT_IP_HEADER: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z
        .string()
        .trim()
        .max(64)
        .regex(/^[A-Za-z0-9-]+$/)
        .optional(),
    ),
    SPLIIT_ADMIN_PASSWORD: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z
        .string()
        .min(14)
        .refine(
          (password) => Buffer.byteLength(password) <= MAX_ADMIN_PASSWORD_BYTES,
          `Admin password must be at most ${MAX_ADMIN_PASSWORD_BYTES} bytes.`,
        )
        .optional(),
    ),
    NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // Next.js inlines NEXT_PUBLIC_* variables at build time. The runtime flag
    // is read when Node.js starts. Either flag enables the feature.
    ENABLE_EXPENSE_DOCUMENTS: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // Runtime override for the currency pre-selected on the new-group form.
    // Takes precedence over NEXT_PUBLIC_DEFAULT_CURRENCY_CODE.
    DEFAULT_CURRENCY_CODE: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().optional(),
    ),
    NEXT_PUBLIC_DEFAULT_CURRENCY_CODE: z.string().optional(),
    EXPENSE_DOCUMENTS_DIR: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().default('expense-documents'),
    ),
    // Lets users delete a group, after a grace period. Requires CRON_SECRET, as
    // groups are only purged by a scheduled call to /api/cron.
    ENABLE_GROUP_DELETION: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // Bearer token the scheduled jobs under /api/cron must be called with.
    // They are disabled while it is unset. Vercel Cron sends it automatically.
    CRON_SECRET: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().optional(),
    ),
    NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // Runtime (non-public) counterpart, see ENABLE_EXPENSE_DOCUMENTS above.
    ENABLE_RECEIPT_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // Runtime (non-public) counterpart, see ENABLE_EXPENSE_DOCUMENTS above.
    ENABLE_CATEGORY_EXTRACT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean().default(false),
    ),
    // .trim() guards against a trailing CR from a CRLF (Windows) .env file: a
    // key ending in "\r" would otherwise fail authentication with a 401.
    OPENAI_API_KEY: z.string().trim().optional(),
    // Optional OpenAI-compatible endpoint (a self-hosted or alternative
    // provider). When unset the SDK's default — the official API — is used.
    OPENAI_BASE_URL: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().url().optional(),
    ),
    OLLAMA_BASE_URL: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z
        .url({ protocol: /^https?$/ })
        .refine((value) => {
          const url = URL.parse(value)
          return (
            !!url && !url.username && !url.password && !url.search && !url.hash
          )
        }, 'Use an Ollama base URL without credentials, query, or fragment')
        .optional(),
    ),
    OLLAMA_RECEIPT_MODEL: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().optional(),
    ),
    OLLAMA_RECEIPT_DISABLE_THINKING: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean(),
    ),
    OLLAMA_RECEIPT_KEEP_MODELS_LOADED: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean(),
    ),
    OLLAMA_RECEIPT_OCR_MODEL: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().optional(),
    ),
    OLLAMA_RECEIPT_IMAGE_MAX_EDGE: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.coerce.number().int().positive().max(MAX_DOCUMENT_SIDE).optional(),
    ),
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.coerce.number().int().min(1).max(600).default(120),
    ),
    OLLAMA_API_KEY: z.string().trim().optional(),
    OLLAMA_ALLOW_INSECURE_TRANSPORT: z.preprocess(
      interpretEnvVarAsBool,
      z.boolean(),
    ),
    OPENAI_MODEL_CATEGORY_EXTRACT: z.preprocess(
      interpretBlankEnvVarAsUndefined,
      z.string().trim().default('gpt-5-nano'),
    ),
  })
  .superRefine((env, ctx) => {
    const adminOrigin = URL.parse(env.BASE_URL ?? env.NEXT_PUBLIC_BASE_URL)
    if (
      env.SPLIIT_ADMIN_PASSWORD &&
      adminOrigin?.protocol !== 'https:' &&
      !(
        adminOrigin?.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(adminOrigin.hostname)
      )
    )
      ctx.addIssue({
        code: ZodIssueCode.custom,
        path: ['BASE_URL'],
        message:
          'Admin sign-in requires an HTTPS BASE_URL or an HTTP loopback address.',
      })
    // Either spelling enables the feature, so either has to satisfy the
    // dependency checks below.
    const enableReceiptExtract =
      env.ENABLE_RECEIPT_EXTRACT || env.NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT
    const enableCategoryExtract =
      env.ENABLE_CATEGORY_EXTRACT || env.NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT
    if (env.ENABLE_GROUP_DELETION && !env.CRON_SECRET) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message:
          'If ENABLE_GROUP_DELETION is set, then CRON_SECRET must be set too, and /api/cron/purge-deleted-groups called on a schedule',
      })
    }
    if (
      enableReceiptExtract &&
      (!env.OLLAMA_BASE_URL ||
        !env.OLLAMA_RECEIPT_OCR_MODEL ||
        !env.OLLAMA_RECEIPT_MODEL)
    ) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message:
          'Receipt scanning requires OLLAMA_BASE_URL, OLLAMA_RECEIPT_OCR_MODEL, and OLLAMA_RECEIPT_MODEL',
      })
    }
    const ollama = env.OLLAMA_BASE_URL && URL.parse(env.OLLAMA_BASE_URL)
    if (
      enableReceiptExtract &&
      ollama &&
      ollama.protocol === 'http:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(ollama.hostname) &&
      !env.OLLAMA_ALLOW_INSECURE_TRANSPORT
    ) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        path: ['OLLAMA_BASE_URL'],
        message:
          'Remote Ollama requires HTTPS. Set OLLAMA_ALLOW_INSECURE_TRANSPORT only for an externally protected connection.',
      })
    }
    if (enableCategoryExtract && !env.OPENAI_API_KEY) {
      ctx.addIssue({
        code: ZodIssueCode.custom,
        message: 'Category extraction requires OPENAI_API_KEY',
      })
    }
  })

export const env = envSchema.parse(process.env)

// The base URL to use everywhere: the runtime override when set, otherwise the
// value baked in at build time.
export const effectiveBaseUrl = env.BASE_URL ?? env.NEXT_PUBLIC_BASE_URL
