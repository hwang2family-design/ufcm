import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold leading-none', {
  variants: {
    variant: {
      default: 'bg-primary/20 text-primary',
      secondary: 'bg-secondary text-secondary-foreground',
      outline: 'border text-muted-foreground',
      success: 'bg-success/20 text-success',
      warning: 'bg-warning/20 text-warning',
      destructive: 'bg-destructive/25 text-red-300',
      info: 'bg-sky-500/20 text-sky-300',
      violet: 'bg-violet-500/20 text-violet-300',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
