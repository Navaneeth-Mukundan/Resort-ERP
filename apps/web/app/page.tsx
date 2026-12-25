import { redirect } from 'next/navigation';
import { DEFAULT_PROPERTY_ID } from '@/lib/shell/properties';
import { propertyPath } from '@/lib/shell/paths';

// Until sign-in (step 5) and the property picker (step 6) exist, land on the default property.
export default function HomePage() {
  redirect(propertyPath(DEFAULT_PROPERTY_ID, 'dashboard'));
}
