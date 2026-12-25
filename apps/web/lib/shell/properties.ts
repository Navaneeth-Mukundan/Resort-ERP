/** Placeholder property list until step 6 loads real properties from the API. */
export interface ShellProperty {
  id: string;
  name: string;
  location: string;
}

export const shellProperties: ShellProperty[] = [
  { id: 'saadiyat', name: 'Saadiyat Beach Villas', location: 'Saadiyat Island' },
  { id: 'yas', name: 'Yas Marina Resort', location: 'Yas Island' },
  { id: 'liwa', name: 'Liwa Desert Camp', location: 'Liwa Oasis' },
];

export const DEFAULT_PROPERTY_ID = 'saadiyat';

export function findProperty(id: string | undefined): ShellProperty | undefined {
  return shellProperties.find((p) => p.id === id);
}
