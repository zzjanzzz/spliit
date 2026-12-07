import { MIN_ACCOUNT_PASSWORD_LENGTH } from '@/lib/account-password'
import { getTranslations } from 'next-intl/server'
import { AccountSetupForm } from './setup-form'

export async function generateMetadata() {
  const t = await getTranslations('Account.Setup')
  return { title: t('title'), robots: { index: false, follow: false } }
}

export default function AccountSetupPage() {
  return <AccountSetupForm minPasswordLength={MIN_ACCOUNT_PASSWORD_LENGTH} />
}
