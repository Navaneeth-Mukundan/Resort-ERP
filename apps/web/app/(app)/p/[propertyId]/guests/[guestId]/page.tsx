import { GuestProfilePage } from '@/components/guests/guest-profile-page';

export default async function Page({ params }: { params: Promise<{ guestId: string }> }) {
  const { guestId } = await params;
  return <GuestProfilePage guestId={guestId} />;
}
