import type { ReactNode } from 'react';
import { PropertyGuard } from '@/components/properties/property-guard';

export default function PropertyLayout({ children }: { children: ReactNode }) {
  return <PropertyGuard>{children}</PropertyGuard>;
}
