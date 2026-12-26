import type { ReactNode } from 'react';
import { BusinessDayGate } from '@/components/night-audit/business-day-gate';
import { PropertyGuard } from '@/components/properties/property-guard';

export default function PropertyLayout({ children }: { children: ReactNode }) {
  return (
    <PropertyGuard>
      <BusinessDayGate>{children}</BusinessDayGate>
    </PropertyGuard>
  );
}
