import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Dialog, Tooltip, Slot } from 'radix-ui';
import { X } from 'lucide-react';

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}

// Local shadcn-style primitives, composed with Radix for keyboard and focus behavior.
export function Button({
  asChild,
  variant = 'outline',
  className,
  ...props
}: ComponentProps<'button'> & { asChild?: boolean; variant?: 'default' | 'ghost' | 'outline' }) {
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      data-slot="button"
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-md px-3 py-2 text-[13px] font-semibold transition-colors duration-150 [&_svg]:size-4',
        variant === 'default'
          ? 'bg-primary text-surface hover:brightness-95 dark:hover:brightness-110'
          : variant === 'outline'
            ? 'border border-border bg-surface hover:bg-background'
            : 'hover:bg-foreground/5',
        className,
      )}
      {...props}
    />
  );
}
export const control =
  'h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-foreground placeholder:text-muted-foreground disabled:opacity-60 aria-invalid:border-destructive';
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn(control, className)} {...props} />;
}
export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(control, 'pr-2', className)} {...props} />;
}
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(control, 'h-24 resize-y py-2', className)} {...props} />;
}
export function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="card"
      className={cn('min-w-0 rounded-lg border border-border bg-surface p-5', className)}
      {...props}
    />
  );
}
export function Field({
  label,
  children,
  error,
  required = true,
}: {
  label: string;
  children: ReactNode;
  error?: string;
  required?: boolean;
}) {
  return (
    <label className="block min-w-0 space-y-2 text-[13px] font-semibold">
      <span className="block">
        {label}
        {required && (
          <span aria-hidden className="text-danger">
            {' '}
            *
          </span>
        )}
      </span>
      {children}
      {error && (
        <span className="block text-xs font-medium text-danger" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}
export function Modal({
  title,
  description,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const [opener] = useState(() => document.activeElement);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/30 dark:bg-background/80" />
        <Dialog.Content
          onCloseAutoFocus={(event) => {
            if (opener instanceof HTMLElement && opener.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
          aria-busy={busy}
          className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-1/2 overflow-y-auto rounded-lg border border-border bg-surface p-5 shadow-lg"
        >
          <Dialog.Title className="pr-8 text-xl font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-2 mb-5 wrap-anywhere text-[13px] text-muted-foreground">
            {description}
          </Dialog.Description>
          {children}
          <Dialog.Close asChild>
            <Button
              disabled={busy}
              variant="ghost"
              className="absolute top-3 right-3 size-9 px-0"
              aria-label="Close"
            >
              <X />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Tip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          side="right"
          className="z-50 rounded-md bg-foreground px-2 py-1 text-xs text-surface"
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
export const menuClass =
  'z-50 min-w-44 rounded-lg border border-border bg-surface p-1 text-[13px] shadow-md';
export const itemClass =
  'flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 data-[highlighted]:bg-primary/10';
