import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CarePageShell } from '@/components/CarePageShell';
import { getCarePageByRoute, getCareStaticParams } from '@/lib/pages';

interface SlugPageProps {
  params: Promise<{ slug: string[] }>;
}

export function generateStaticParams() {
  return getCareStaticParams();
}

export async function generateMetadata({ params }: SlugPageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = getCarePageByRoute('/' + slug.join('/'));
  if (!page) return { title: 'Not Found | Care Guide BD' };
  return {
    title: page.title,
    description: page.description || undefined,
  };
}

export default async function CatchAllPage({ params }: SlugPageProps) {
  const { slug } = await params;
  const page = getCarePageByRoute('/' + slug.join('/'));
  if (!page) notFound();
  return <CarePageShell bodyHtml={page.bodyHtml} />;
}
