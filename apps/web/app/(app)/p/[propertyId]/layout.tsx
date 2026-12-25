import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { findProperty } from '@/lib/shell/properties';

export default async function PropertyLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ propertyId: string }>;
}) {
  const { propertyId } = await params;
  if (!findProperty(propertyId)) notFound();
  return children;
}
