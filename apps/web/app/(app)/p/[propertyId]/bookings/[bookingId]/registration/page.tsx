import { RegistrationCard } from '@/components/front-desk/registration-card';

export default async function Page({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  return <RegistrationCard bookingId={bookingId} />;
}
