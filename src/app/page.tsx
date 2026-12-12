import { notFound } from 'next/navigation';
import { CarePageShell } from '@/components/CarePageShell';
import { getCarePageByRoute } from '@/lib/pages';

export default function HomePage() {
  const page = getCarePageByRoute('/');
  if (!page) notFound();
  return <CarePageShell bodyHtml={page.bodyHtml} />;
}
