/**
 * The words of the reports, as printed in the Excel and PDF files (English, like the invoices). The page has the same words
 * in its message files, so that it can be translated; a test there keeps the two the same.
 */
export const REPORT_TEXT = {
  titles: {
    occupancy: 'Occupancy, ADR and RevPAR',
    'front-desk': 'Arrivals, departures and in house',
    guests: 'Guest nationality and source mix',
    'guest-registration': 'Guest registration',
    'profit-loss': 'Profit and loss',
    revenue: 'Revenue',
    tax: 'Tax report',
    payments: 'Payments',
    outstanding: 'Outstanding balances',
    expenses: 'Expenses and budget',
    staff: 'Staff and document expiry',
  },
  tables: {
    days: 'By day', months: 'By month', properties: 'By property', arrivals: 'Arrivals', departures: 'Departures', in_house: 'In house',
    nationalities: 'By nationality', sources: 'By source', registration: 'Registered guests', profit_loss: 'Profit and loss', types: 'By type of revenue',
    unit_types: 'By unit type', vat: 'VAT by rate', fees: 'Other taxes and fees', tax_summary: 'Summary by property', documents: 'Tax invoices and credit notes',
    not_invoiced: 'Finished bills without a tax invoice', methods: 'By method', users: 'By user', balances: 'Balances owed', categories: 'By category',
    vendors: 'By vendor', budget: 'Budget and actual', staff: 'Staff', expiry: 'Documents expired or expiring by the end of the period',
  },
  columns: {
    day: 'Date', month: 'Month', property: 'Property', sold: 'Nights sold', available: 'Nights available', occupancy: 'Occupancy', room_revenue: 'Room revenue',
    adr: 'ADR', revpar: 'RevPAR', booking: 'Booking', guest: 'Guest', phone: 'Phone', unit: 'Unit', arrival: 'Arrival', departure: 'Departure', nights: 'Nights',
    adults: 'Adults', children: 'Children', status: 'Status', nationality: 'Nationality', bookings: 'Bookings', guests: 'Guests', share: 'Share', source: 'Source',
    type: 'Type', amount: 'Amount', other_revenue: 'Other revenue', credits: 'Credit notes', revenue: 'Revenue', unit_type: 'Unit type', line: 'Line', combined: 'Combined',
    rate: 'VAT rate', taxable: 'Taxable amount', vat: 'VAT', fee: 'Tax or fee', trn: 'TRN', fees: 'Other taxes and fees', input_vat: 'Recoverable VAT on expenses',
    net_vat: 'VAT to pay', number: 'Number', customer: 'Customer', net: 'Before VAT', total: 'Total', method: 'Method', received: 'Received', refunded: 'Refunded', net_received: 'Net received',
    user: 'User', name: 'Name', paid: 'Paid', balance: 'Balance', days_since: 'Days since departure', category: 'Category', subcategory: 'Sub-category', count: 'Expenses',
    gross: 'Amount with VAT', cost: 'Cost', vendor: 'Vendor', budget: 'Budget', actual: 'Actual', difference: 'Left', used: 'Used', department: 'Department',
    designation: 'Designation', employment: 'Employment', joining: 'Joined', leaving: 'Last day', document: 'Document', expiry: 'Expires', days_left: 'Days left',
    full_name: 'Full name', first_name: 'First name', last_name: 'Last name', id_type: 'ID type', id_number: 'ID number', id_expiry: 'ID expiry', date_of_birth: 'Date of birth',
    email: 'Email', address: 'Address', company: 'Company', checked_in: 'Checked in',
  },
  figures: {
    occupancy: 'Occupancy', sold: 'Nights sold', adr: 'ADR', revpar: 'RevPAR', arrivals: 'Arrivals', departures: 'Departures', in_house: 'In house', bookings: 'Bookings',
    guests: 'Guests', nights: 'Nights', average_stay: 'Average nights per stay', nationalities: 'Nationalities', revenue: 'Revenue', room_revenue: 'Room revenue',
    other_revenue: 'Other revenue', credits: 'Credit notes', expenses: 'Expenses', profit: 'Profit', margin: 'Profit margin', vat: 'VAT on sales', fees: 'Other taxes and fees',
    input_vat: 'Recoverable VAT on expenses', net_vat: 'VAT to pay', received: 'Received', refunded: 'Refunded', net: 'Net received', owed_all: 'Owed now, all bills',
    owed: 'Owed on these bills', bills: 'Bills', cost: 'Cost', pending: 'Waiting for approval', budget: 'Budget', staff: 'Employees', expired: 'Documents expired', expiring: 'Documents expiring',
  },
  charts: {
    occupancy: 'Occupancy', movements: 'Arrivals and departures', nationalities: 'Guests by nationality', revenue: 'Revenue', profit_loss: 'Revenue and expenses',
    taxes: 'VAT and fees', methods: 'Net received by method', ageing: 'Owed, by days since departure', categories: 'Cost by category', departments: 'Employees by department',
  },
  values: {
    // Revenue and the profit and loss
    room: 'Room', extras: 'Extras', folio: 'Bills without a booking', fee: 'Cancellation and no-show fees', credit: 'Credit notes', total_revenue: 'Total revenue',
    total_expenses: 'Total expenses', payroll: 'Payroll', not_tracked: 'Not tracked yet', profit: 'Profit', other_revenue: 'Other revenue', not_set: 'Not set', no_vendor: 'No vendor',
    unrecorded: 'Not recorded', others: 'Others', total: 'Total',
    // Charts
    arrivals: 'Arrivals', departures: 'Departures', revenue: 'Revenue', expenses: 'Expenses', vat: 'VAT', not_due: 'Still staying', up_to_30: '0 to 30', up_to_60: '31 to 60', over_60: 'Over 60',
    // Sources, methods, statuses, kinds
    direct: 'Direct', website: 'Website', phone: 'Phone', walk_in: 'Walk-in', booking_com: 'Booking.com', makemytrip: 'MakeMyTrip', airbnb: 'Airbnb', expedia: 'Expedia', agent: 'Agent', other: 'Other',
    cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', online: 'Online', city_ledger: 'City ledger',
    confirmed: 'Confirmed', checked_in: 'Checked in', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show', open: 'Open', closed: 'Closed', restaurant: 'Restaurant',
    invoice: 'Tax invoice', credit_note: 'Credit note', active: 'Active', suspended: 'Suspended', left: 'Left',
    full_time: 'Full time', part_time: 'Part time', temporary: 'Temporary',
    passport: 'Passport', visa: 'Visa', emirates_id: 'Emirates ID', labour_card: 'Labour card', contract: 'Contract',
  },
  notes: {
    future: 'Days still to come count the bookings as they are now.',
    revenue: 'Revenue is before tax. Room nights count on the night, extras on the arrival day, cancellation and no-show fees on the day they were charged and credit notes on the day they were issued.',
    profit_loss: 'Revenue is before tax and after credit notes. Expenses are the approved ones, without recoverable VAT. Payroll is not tracked yet: salaries are only counted when they were entered as expenses.',
    tax: 'Counted from the tax invoices and credit notes issued in the period. Recoverable VAT comes from the approved expenses of the period. Have your accountant check it before filing.',
    not_invoiced: 'Bills that ended in the period and have no tax invoice are listed separately. Their VAT is not in the figures yet.',
    outstanding: 'Balances are as of now. The period picks the bills by arrival day, or by the day a bill without a booking was opened.',
    expenses: 'Approved expenses only. Cost is without recoverable VAT. For part of a month, that share of its budget is used.',
    registration: 'The format of the authority is still to be confirmed. The columns and their order can be changed.',
    occupancy: 'Units that are out of order are not counted as available.',
  },
  labels: { period: '{from} to {to}', all: 'All properties', created: 'Created {at}', page: 'Page {page} of {pages}', currency: 'All amounts are in UAE dirhams (AED).', empty: 'Nothing in this period.' },
} as const;
export type ReportWords = keyof typeof REPORT_TEXT;
