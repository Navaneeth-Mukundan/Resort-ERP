import { describe, expect, it } from 'vitest';
import { readChoice, readDay, readMoney, splitName, suggestColumns } from './imports';

describe('reading an import file', () => {
  it('reads days with the day first and refuses days that do not exist', () => {
    expect(['2025-03-05', '5/3/2025', '05.03.2025', '5 Mar 2025', '5-March-2025'].map(readDay)).toEqual(Array(5).fill('2025-03-05'));
    expect(['31/02/2025', '3/25/2025', '2025', 'soon', ''].map(readDay)).toEqual(Array(5).fill(null));
  });
  it('reads amounts as fils', () => {
    expect(['1,250.50', 'AED 1250.5', '0', '19.99'].map(readMoney)).toEqual([125050, 125050, 0, 1999]);
    expect(['-5', 'free', '', '1.2.3'].map(readMoney)).toEqual([null, null, null, null]);
  });
  it('finds words however they are written', () => {
    expect(readChoice('Booking.com', ['direct', 'booking_com'])).toBe('booking_com');
    expect(readChoice('Walk-in', ['walk_in'])).toBe('walk_in');
    expect(readChoice('fax', ['walk_in'])).toBeNull();
  });
  it('splits a full name only when there is no family name', () => {
    expect(splitName('Mary Ann Smith', '')).toEqual({ firstName: 'Mary Ann', lastName: 'Smith' });
    expect(splitName('Mary Ann', 'Smith')).toEqual({ firstName: 'Mary Ann', lastName: 'Smith' });
    expect(splitName('Mary', '')).toEqual({ firstName: 'Mary', lastName: '' });
  });
  it('maps headers, the exact ones first', () => {
    expect(suggestColumns('bookings', ['Check-in', 'Check-out', 'Room', 'Guest', 'Amount', 'Amount paid'])).toEqual({ arrival: 0, departure: 1, unit: 2, guest: 3, total: 4, paid: 5 });
    expect(suggestColumns('employees', ['Title', 'Designation', 'Name'])).toEqual({ designation: 1, firstName: 2 });
  });
});
