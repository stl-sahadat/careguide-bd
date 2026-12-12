import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/AdminDashboard';

export const metadata: Metadata = {
  title: 'Admin Panel | Care Guide BD',
  description: 'Manage Care Guide BD contacts, subscribers, food orders, and users.',
};

export default function AdminPage() {
  return <AdminDashboard />;
}
