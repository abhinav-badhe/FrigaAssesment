import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, errorMessage, type Credentials } from '../api/http';
import { useAuth } from '../providers/AuthProvider';
import { Brand } from '../components/Brand';

export function AuthPage({ signup = false }: { signup?: boolean }) {
  const { session, signIn } = useAuth();
  const [visible, setVisible] = useState(false);
  const [created, setCreated] = useState(false);
  const config = useQuery({
    queryKey: ['config'],
    queryFn: async () =>
      (await api.get<{ data: { registrationEnabled: boolean } }>('/config')).data.data,
  });
  const schema = z.object({
    name: signup
      ? z.string().trim().min(2, 'Enter at least two characters.').max(80)
      : z.string().optional(),
    email: z.string().trim().pipe(z.email('Enter a valid email address.')),
    password: z
      .string()
      .min(1, 'Enter your password.')
      .max(128)
      .refine((v) => !signup || v.trim().length >= 12, 'Use at least 12 characters.'),
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });
  if (session) return <Navigate to="/" replace />;
  if (signup && config.data?.registrationEnabled === false) return <Navigate to="/login" replace />;
  async function submit(values: Credentials) {
    try {
      if (signup && !created) {
        await api.post('/auth/register', values);
        setCreated(true);
      }
      await signIn(values);
    } catch (error) {
      setError('root', { message: errorMessage(error) });
    }
  }
  return (
    <main className="auth-layout">
      <aside className="story">
        <Brand />
        <div className="pitch">
          <div className="eyebrow">Service monitoring</div>
          <h1>
            From first alert
            <br />
            to <em>resolution.</em>
          </h1>
          <p>Track service health, coordinate your team, and keep every incident in one place.</p>
        </div>
        <svg className="trace" aria-hidden="true" viewBox="0 0 720 180" fill="none">
          <path
            d="M0 100H205L224 86L251 112L279 24L309 155L339 69L366 100H720"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle cx="524" cy="100" r="23" fill="currentColor" opacity=".14" />
          <circle cx="524" cy="100" r="8" fill="currentColor" />
        </svg>
      </aside>
      <section className="auth-panel">
        <form onSubmit={handleSubmit(submit)} noValidate>
          <h2>{signup ? 'Create your account' : 'Welcome back'}</h2>
          <p>
            {signup
              ? 'Join the demo workspace as a Viewer.'
              : 'Sign in to your IncidentFlow workspace.'}
          </p>
          {signup && (
            <label>
              Full name
              <input
                {...register('name')}
                autoComplete="name"
                placeholder="Your name"
                disabled={created}
              />
              <small role="alert">{errors.name?.message}</small>
            </label>
          )}
          <label>
            Email address
            <input
              {...register('email')}
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
            />
            <small role="alert">{errors.email?.message}</small>
          </label>
          <label htmlFor="password">Password</label>
          <div className="password">
            <input
              id="password"
              {...register('password')}
              autoComplete={signup ? 'new-password' : 'current-password'}
              type={visible ? 'text' : 'password'}
              placeholder={signup ? 'At least 12 characters' : 'Enter your password'}
            />
            <button
              type="button"
              className="icon"
              aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </div>
          <small role="alert">{errors.password?.message}</small>
          {created && <p>Account created. Sign in to continue.</p>}
          {errors.root && (
            <div className="error" role="alert">
              {errors.root.message}
            </div>
          )}
          <button
            className="primary"
            disabled={isSubmitting || (signup && !config.data?.registrationEnabled)}
          >
            {isSubmitting ? 'Please wait…' : signup && !created ? 'Create account' : 'Sign in'}{' '}
            <ArrowRight size={18} />
          </button>
          {config.isError && (
            <button type="button" onClick={() => void config.refetch()}>
              Retry registration settings
            </button>
          )}
          {config.data?.registrationEnabled && (
            <div className="switch">
              {signup ? 'Already registered? ' : 'New to IncidentFlow? '}
              <Link to={signup ? '/login' : '/register'}>
                {signup ? 'Sign in' : 'Create account'}
              </Link>
            </div>
          )}
        </form>
      </section>
    </main>
  );
}
