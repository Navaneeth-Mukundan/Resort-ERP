import { PropertyWizard } from '@/components/properties/wizard/wizard';

export default async function SetupPage({ params }: { params: Promise<{ propertyId: string }> }) {
  const { propertyId } = await params;
  return <PropertyWizard propertyId={propertyId} />;
}
