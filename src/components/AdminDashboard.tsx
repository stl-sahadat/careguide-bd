'use client';

import React, { useEffect, useState } from 'react';

interface ContactRow {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  help_with?: string | null;
  message: string;
  created_at: string;
}

interface SubscriberRow {
  id: number;
  email: string;
  created_at: string;
}

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  created_at: string;
}

interface OverviewData {
  mysqlConnected: boolean;
  contacts: ContactRow[];
  subscribers: SubscriberRow[];
  users: UserRow[];
  orders: Array<{ id: number; name: string; department?: string; status: string; created_at: string }>;
  faqs: Array<{ question?: string; title?: string }>;
  foods: Array<{ name?: string; title?: string; price?: number | string }>;
  blogs: Array<{ title?: string }>;
}

type TabKey = 'overview' | 'contacts' | 'mailing' | 'food' | 'users';

export function AdminDashboard() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<TabKey>('overview');
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string>('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const fetchOverview = async (authToken: string) => {
    setError('');
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        localStorage.removeItem('cg_admin_token');
        setToken(null);
        return;
      }
      const json = (await res.json()) as OverviewData & { success?: boolean; message?: string };
      if (!res.ok) {
        setError(json.message || 'Failed to load dashboard data.');
        return;
      }
      setData(json);
    } catch {
      setError('Network error while loading admin data.');
    }
  };

  useEffect(() => {
    const saved = localStorage.getItem('cg_admin_token');
    setToken(saved);
    setReady(true);
    if (saved) {
      void fetchOverview(saved);
    }
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json()) as { token?: string; message?: string };
      if (!res.ok || !json.token) {
        setError(json.message || 'Invalid credentials.');
        return;
      }
      localStorage.setItem('cg_admin_token', json.token);
      setToken(json.token);
      await fetchOverview(json.token);
    } catch {
      setError('Unable to sign in right now.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('cg_admin_token');
    setToken(null);
    setData(null);
  };

  if (!ready) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f8fafc', fontFamily: 'sans-serif' }}>
        Loading Admin Panel...
      </div>
    );
  }

  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f1f5f9', padding: '24px', fontFamily: 'sans-serif' }}>
        <div style={{ width: '100%', maxWidth: '420px', background: '#ffffff', borderRadius: '16px', padding: '32px', boxShadow: '0 10px 30px rgba(15, 23, 42, 0.08)', border: '1px solid #e2e8f0' }}>
          <div style={{ marginBottom: '20px' }}>
            <span style={{ display: 'inline-block', padding: '4px 10px', borderRadius: '999px', background: '#ecfdf5', color: '#065f46', fontSize: '12px', fontWeight: 600 }}>
              Care Guide BD Admin
            </span>
            <h1 style={{ marginTop: '10px', fontSize: '24px', fontWeight: 700, color: '#0f172a' }}>
              Admin Sign In
            </h1>
            <p style={{ marginTop: '6px', fontSize: '14px', color: '#475569' }}>
              Sign in to manage contacts, subscribers, food orders, and users.
            </p>
          </div>

          {error && (
            <div style={{ marginBottom: '16px', padding: '10px 12px', borderRadius: '8px', background: '#fef2f2', color: '#b91c1c', fontSize: '13px' }}>
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@careguidebd.com"
                style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', boxSizing: 'border-box' }}
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              style={{ marginTop: '6px', padding: '11px 16px', borderRadius: '8px', border: 'none', background: '#0B4D2C', color: '#ffffff', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
            >
              {loginBusy ? 'Signing in...' : 'Sign In to Admin Panel'}
            </button>
          </form>

          <div style={{ marginTop: '18px', textAlign: 'center' }}>
            <a href="/" style={{ fontSize: '13px', color: '#0B4D2C', textDecoration: 'none', fontWeight: 600 }}>
              Back to Website
            </a>
          </div>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: TabKey; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'contacts', label: `Contacts (${data?.contacts.length ?? 0})` },
    { id: 'mailing', label: `Subscribers (${data?.subscribers.length ?? 0})` },
    { id: 'food', label: `Food & Orders (${data?.foods.length ?? 0})` },
    { id: 'users', label: `Users (${data?.users.length ?? 0})` },
  ];

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', fontFamily: 'sans-serif', color: '#0f172a' }}>
      <header style={{ background: '#0B4D2C', color: '#ffffff', padding: '16px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <strong style={{ fontSize: '18px' }}>Care Guide BD Admin Panel</strong>
          <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '999px', background: data?.mysqlConnected ? '#10b981' : '#f59e0b', color: '#0f172a', fontWeight: 700 }}>
            {data?.mysqlConnected ? 'MySQL Connected' : 'Demo Mode (Set MySQL in .env.local)'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <a href="/" style={{ color: '#e2e8f0', textDecoration: 'none', fontSize: '13px', fontWeight: 600 }}>
            View Site
          </a>
          <button
            onClick={handleLogout}
            style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.3)', background: 'transparent', color: '#ffffff', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
          >
            Sign Out
          </button>
        </div>
      </header>

      <main style={{ maxWidth: '1200px', margin: '0 auto', padding: '24px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '24px' }}>
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: '9px 16px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: tab === t.id ? '#0B4D2C' : '#ffffff',
                color: tab === t.id ? '#ffffff' : '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '8px', background: '#fef2f2', color: '#b91c1c', fontSize: '14px' }}>
            {error}
          </div>
        )}

        {tab === 'overview' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
            {[
              { label: 'Contact Messages', value: data?.contacts.length ?? 0 },
              { label: 'Newsletter Subscribers', value: data?.subscribers.length ?? 0 },
              { label: 'Food Menu Items', value: data?.foods.length ?? 0 },
              { label: 'Food Orders', value: data?.orders.length ?? 0 },
              { label: 'Published FAQs', value: data?.faqs.length ?? 0 },
              { label: 'Registered Users', value: data?.users.length ?? 0 },
            ].map((card) => (
              <div key={card.label} style={{ background: '#ffffff', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '13px', color: '#64748b', fontWeight: 600 }}>{card.label}</div>
                <div style={{ fontSize: '30px', fontWeight: 700, color: '#0B4D2C', marginTop: '6px' }}>{card.value}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'contacts' && (
          <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
              <thead style={{ background: '#f1f5f9', textAlign: 'left' }}>
                <tr>
                  <th style={{ padding: '12px 16px' }}>Name</th>
                  <th style={{ padding: '12px 16px' }}>Email</th>
                  <th style={{ padding: '12px 16px' }}>Phone</th>
                  <th style={{ padding: '12px 16px' }}>Message</th>
                </tr>
              </thead>
              <tbody>
                {(data?.contacts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ padding: '20px 16px', color: '#64748b', textAlign: 'center' }}>
                      No contact submissions yet.
                    </td>
                  </tr>
                ) : (
                  data?.contacts.map((c) => (
                    <tr key={c.id} style={{ borderTop: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600 }}>{c.name}</td>
                      <td style={{ padding: '12px 16px' }}>{c.email}</td>
                      <td style={{ padding: '12px 16px' }}>{c.phone || '-'}</td>
                      <td style={{ padding: '12px 16px' }}>{c.message}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'mailing' && (
          <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
              <thead style={{ background: '#f1f5f9', textAlign: 'left' }}>
                <tr>
                  <th style={{ padding: '12px 16px' }}>ID</th>
                  <th style={{ padding: '12px 16px' }}>Email</th>
                  <th style={{ padding: '12px 16px' }}>Subscribed At</th>
                </tr>
              </thead>
              <tbody>
                {(data?.subscribers ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ padding: '20px 16px', color: '#64748b', textAlign: 'center' }}>
                      No newsletter subscribers yet.
                    </td>
                  </tr>
                ) : (
                  data?.subscribers.map((s) => (
                    <tr key={s.id} style={{ borderTop: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '12px 16px' }}>{s.id}</td>
                      <td style={{ padding: '12px 16px', fontWeight: 600 }}>{s.email}</td>
                      <td style={{ padding: '12px 16px' }}>{s.created_at}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'food' && (
          <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '20px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '12px' }}>Seeded Food Menu Items</h2>
            {(data?.foods ?? []).length === 0 ? (
              <p style={{ color: '#64748b', fontSize: '14px' }}>No food items found.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '14px', lineHeight: '1.8' }}>
                {data?.foods.slice(0, 25).map((item, idx) => (
                  <li key={idx}>
                    {item.name || item.title || 'Menu Item'} {item.price ? `- ${item.price}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
              <thead style={{ background: '#f1f5f9', textAlign: 'left' }}>
                <tr>
                  <th style={{ padding: '12px 16px' }}>Name</th>
                  <th style={{ padding: '12px 16px' }}>Email</th>
                  <th style={{ padding: '12px 16px' }}>Role</th>
                </tr>
              </thead>
              <tbody>
                {(data?.users ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ padding: '20px 16px', color: '#64748b', textAlign: 'center' }}>
                      No registered MySQL users yet.
                    </td>
                  </tr>
                ) : (
                  data?.users.map((u) => (
                    <tr key={u.id} style={{ borderTop: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600 }}>{u.name}</td>
                      <td style={{ padding: '12px 16px' }}>{u.email}</td>
                      <td style={{ padding: '12px 16px' }}>{u.role}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
