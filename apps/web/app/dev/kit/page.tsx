import { PRODUCT_NAME } from '@resort/shared';
import { KitGallery } from './kit-gallery';

export const metadata = { title: `Design kit · ${PRODUCT_NAME}` };

export default function KitPage() {
  return <KitGallery />;
}
