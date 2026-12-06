import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useTranslations } from 'next-intl'
import { Search, X } from 'lucide-react'

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  onValueChange?: (value: string) => void
}

const SearchBar = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, onValueChange, ...props }, ref) => {
    const t = useTranslations('Expenses')
    const [value, _setValue] = React.useState('')

    const setValue = (v: string) => {
      _setValue(v)
      onValueChange && onValueChange(v)
    }

    return (
      <div className="relative mx-4 flex sm:mx-6">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type={type ?? 'search'}
          className={cn(
            'h-11 bg-muted/50 ps-10 pe-10 [&::-webkit-search-cancel-button]:appearance-none',
            className,
          )}
          ref={ref}
          placeholder={t("searchPlaceholder")}
          aria-label={t('searchPlaceholder')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          {...props}
        />
        {value && (
          <Button type="button" size="icon" variant="ghost" className="absolute end-1 top-1/2 size-9 -translate-y-1/2 text-muted-foreground" aria-label={t('clearSearch')} onClick={() => setValue('')}>
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>
    )
  },
)
SearchBar.displayName = 'SearchBar'

export { SearchBar }
