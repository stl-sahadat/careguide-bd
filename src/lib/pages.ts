import pagesData from '@/data/pages.json';

export interface CarePageEntry {
  title: string;
  description: string;
  bodyHtml: string;
}

const PAGES = pagesData as Record<string, CarePageEntry>;

export function getCarePageByRoute(route: string): CarePageEntry | null {
  const normalized = route === '/' ? '/' : '/' + route.replace(/^\/+|\/+$/g, '');
  return PAGES[normalized] ?? null;
}

export function getCareStaticParams(): Array<{ slug: string[] }> {
  return Object.keys(PAGES)
    .filter((route) => route !== '/' && route !== '/404')
    .map((route) => ({
      slug: route.replace(/^\/+/, '').split('/'),
    }));
}
