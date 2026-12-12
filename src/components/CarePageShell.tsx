'use client';

import { useEffect, useRef } from 'react';

interface CarePageShellProps {
  bodyHtml: string;
}

export function CarePageShell({ bodyHtml }: CarePageShellProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const handleSubmit = async (event: Event) => {
      const form = event.target as HTMLFormElement | null;
      if (!form || form.tagName !== 'FORM') return;
      event.preventDefault();

      const data = Object.fromEntries(new FormData(form).entries());
      const path = window.location.pathname;
      let endpoint = '/api/contact';
      if (path.includes('/login')) endpoint = '/api/auth/login';
      else if (path.includes('/register')) endpoint = '/api/auth/register';
      else if (!form.querySelector('input[name="name"]') && !form.querySelector('textarea')) {
        endpoint = '/api/mailing';
      }

      const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      const originalText = submitBtn?.textContent ?? '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Processing...';
      }

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        });
        const json = (await res.json()) as {
          success?: boolean;
          message?: string;
          token?: string;
        };
        if (json.token) {
          localStorage.setItem('cg_admin_token', json.token);
          window.location.href = '/dashboard/';
          return;
        }
        let notice = form.querySelector<HTMLDivElement>('[data-form-notice]');
        if (!notice) {
          notice = document.createElement('div');
          notice.setAttribute('data-form-notice', '1');
          notice.style.marginTop = '12px';
          notice.style.fontSize = '14px';
          notice.style.fontWeight = '600';
          notice.style.color = res.ok ? '#15803d' : '#b91c1c';
          form.appendChild(notice);
        }
        notice.textContent =
          json.message || (res.ok ? 'Submitted successfully.' : 'Request failed.');
        if (res.ok) form.reset();
      } catch {
        // ignore network error
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    };

    root.addEventListener('submit', handleSubmit);
    return () => root.removeEventListener('submit', handleSubmit);
  }, [bodyHtml]);

  return <div ref={containerRef} dangerouslySetInnerHTML={{ __html: bodyHtml }} />;
}
