import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, errorMessage, type Credentials } from '../api/http';
import { useAuth } from '../providers/AuthProvider';
import { Button, Input, Field, Card } from '../components/ui/primitives';
import { ThemeSwitch } from '../components/Layout';
import { Brand } from '../components/Brand';

export function AuthPage({ signup = false }: { signup?: boolean }) {
  const { session, signIn } = useAuth();
  const [visible, setVisible] = useState(false);
  const [created, setCreated] = useState(false);
  const config = useQuery({
    queryKey: ['config'],
    queryFn: async ({ signal }) => {
      const response = await api.get('/config', { signal });
      return z.object({ registrationEnabled: z.boolean() }).parse(response.data?.data);
    },
  });
  const schema = z.object({
    name:
      signup && !created
        ? z.string().trim().min(2, 'Enter at least two characters.').max(80)
        : z.string().optional(),
    email: z.string().trim().pipe(z.email('Enter a valid email address.')),
    password: z
      .string()
      .min(1, 'Enter your password.')
      .max(128)
      .refine((v) => !signup || created || v.trim().length >= 12, 'Use at least 12 characters.'),
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });
  if (session) return <Navigate to="/" replace />;
  const registering = signup && !created;
  const canRegister = !config.isError && config.data?.registrationEnabled === true;
  if (registering && !config.isError && config.data?.registrationEnabled === false)
    return <Navigate to="/login" replace />;
  async function submit(values: Credentials) {
    try {
      if (registering) {
        if (!canRegister) return;
        await api.post('/auth/register', values);
        setCreated(true);
      }
      await signIn(values);
    } catch (error) {
      setError('root', { message: errorMessage(error) });
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-16">
      <div className="absolute top-4 right-4">
        <ThemeSwitch compact />
      </div>
      <div className="w-full max-w-[400px] space-y-5">
        <Brand />
        <Card className="sm:p-6">
          <h1 className="text-2xl">{signup && !created ? 'Create account' : 'Sign in'}</h1>
          <p className="mt-2 mb-5 text-[13px] text-muted-foreground">
            {created
              ? 'Account created. Sign in to continue.'
              : signup
                ? 'New accounts join the workspace as Viewers.'
                : 'Enter your workspace credentials.'}
          </p>
          <form className="space-y-4" onSubmit={handleSubmit(submit)} noValidate>
            {signup && !created && (
              <Field label="Full name" error={errors.name?.message}>
                <Input required autoComplete="name" {...register('name')} />
              </Field>
            )}
            <Field label="Email address" error={errors.email?.message}>
              <Input required autoComplete="email" type="email" {...register('email')} />
            </Field>
            <div className="space-y-2">
              <label className="text-[13px] font-semibold" htmlFor="password">
                Password{' '}
                <span aria-hidden className="text-danger">
                  *
                </span>
              </label>
              <div className="relative mt-2">
                <Input
                  className="pr-10"
                  required
                  {...register('password')}
                  id="password"
                  type={visible ? 'text' : 'password'}
                  autoComplete={signup && !created ? 'new-password' : 'current-password'}
                />
                <Button
                  type="button"
                  variant="ghost"
                  className="absolute top-0 right-0 size-9 px-0 text-muted-foreground"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              {signup && !created && (
                <p className="text-xs text-muted-foreground">Use at least 12 characters.</p>
              )}
              {errors.password && (
                <p role="alert" className="text-xs text-danger">
                  {errors.password.message}
                </p>
              )}
            </div>
            {errors.root && (
              <p className="text-danger" role="alert">
                {errors.root.message}
              </p>
            )}
            <Button
              variant="default"
              className="w-full"
              disabled={isSubmitting || (registering && !canRegister)}
            >
              {isSubmitting ? 'Please wait…' : signup && !created ? 'Create account' : 'Sign in'}
              <ArrowRight />
            </Button>
          </form>
          {config.isError && !created && (
            <div className="mt-4 space-y-2 text-[13px]">
              <p role="alert">
                Account settings could not be loaded. Registration is temporarily unavailable.
              </p>
              <Button disabled={config.isFetching} onClick={() => void config.refetch()}>
                Retry account settings
              </Button>
            </div>
          )}
          {(signup || canRegister) && !created && (
            <p className="mt-5 text-[13px] text-muted-foreground">
              {signup ? 'Already have an account? ' : 'New to IncidentFlow? '}
              <Link
                className="font-semibold text-link hover:underline"
                to={signup ? '/login' : '/register'}
              >
                {signup ? 'Sign in' : 'Create account'}
              </Link>
            </p>
          )}
        </Card>
      </div>
    </main>
  );
}
