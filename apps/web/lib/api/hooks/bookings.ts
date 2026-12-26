import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActivityRecord,
  AvailabilityResult,
  BookingListItem,
  BookingRecord,
  BookingViewCounts,
  CalendarData,
  CancelBookingInput,
  CancellationPreview,
  CancellationTerms,
  CheckInInput,
  CheckOutInput,
  CreateBookingInput,
  FrontDeskData,
  ModifyBookingInput,
  ModifyPreview,
  MoveRoomInput,
  PriceBreakdown,
  QuoteBookingInput,
  TaxConfigFields,
  TaxConfigRecord,
} from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;

export interface QuoteResult {
  breakdown: PriceBreakdown;
  terms: CancellationTerms;
  conflicts: { unitId: string; unitName: string; reason: 'booked' | 'blocked' }[];
}

export interface BookingListParams extends ListParams {
  view?: string;
  arrivalFrom?: string;
  arrivalTo?: string;
  departureFrom?: string;
  departureTo?: string;
  unitTypeId?: string;
}

export const bookingsApi = {
  availability: (propertyId: string, q: { arrival: string; departure: string; adults: number; children: number; excludeBookingId?: string }) =>
    api.get<AvailabilityResult>(`${base(propertyId)}/availability`, { query: q }),
  quote: (propertyId: string, input: QuoteBookingInput) => api.post<QuoteResult>(`${base(propertyId)}/bookings/quote`, { body: input }),
  create: (propertyId: string, input: CreateBookingInput) => api.post<BookingRecord>(`${base(propertyId)}/bookings`, { body: input }),
  list: (propertyId: string, params: BookingListParams) => api.list<BookingListItem>(`${base(propertyId)}/bookings`, { query: bookingQuery(params) }),
  views: (propertyId: string) => api.get<BookingViewCounts>(`${base(propertyId)}/bookings/views`),
  one: (propertyId: string, id: string) => api.get<BookingRecord>(`${base(propertyId)}/bookings/${id}`),
  activity: (propertyId: string, id: string) => api.get<ActivityRecord[]>(`${base(propertyId)}/bookings/${id}/activity`),
  previewChange: (propertyId: string, id: string, input: ModifyBookingInput) => api.post<ModifyPreview>(`${base(propertyId)}/bookings/${id}/preview-change`, { body: input }),
  modify: (propertyId: string, id: string, input: ModifyBookingInput) => api.patch<BookingRecord>(`${base(propertyId)}/bookings/${id}`, { body: input }),
  cancellationPreview: (propertyId: string, id: string, noShow: boolean) =>
    api.get<CancellationPreview>(`${base(propertyId)}/bookings/${id}/cancellation-preview`, { query: { noShow } }),
  cancel: (propertyId: string, id: string, input: CancelBookingInput) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/cancel`, { body: input }),
  noShow: (propertyId: string, id: string, input: { reason?: string; waivePenalty?: boolean }) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/no-show`, { body: input }),
  duplicate: (propertyId: string, id: string, input: { arrival: string; departure: string; autoAssign: boolean }) =>
    api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/duplicate`, { body: input }),
  writeOff: (propertyId: string, id: string, input: { reason: string }) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/write-off`, { body: input }),
  calendar: (propertyId: string, from: string, days: number) => api.get<CalendarData>(`${base(propertyId)}/calendar`, { query: { from, days } }),
  frontDesk: (propertyId: string) => api.get<FrontDeskData>(`${base(propertyId)}/front-desk`),
  checkIn: (propertyId: string, id: string, lineId: string, input: CheckInInput) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/units/${lineId}/check-in`, { body: input }),
  moveRoom: (propertyId: string, id: string, lineId: string, input: MoveRoomInput) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/units/${lineId}/move`, { body: input }),
  checkOut: (propertyId: string, id: string, lineId: string, input: CheckOutInput) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/units/${lineId}/check-out`, { body: input }),
  undoCheckIn: (propertyId: string, id: string, lineId: string, reason: string) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/units/${lineId}/undo-check-in`, { body: { reason } }),
  undoCheckOut: (propertyId: string, id: string, lineId: string, reason: string) => api.post<BookingRecord>(`${base(propertyId)}/bookings/${id}/units/${lineId}/undo-check-out`, { body: { reason } }),
  taxes: (propertyId: string) => api.get<TaxConfigRecord[]>(`${base(propertyId)}/tax-configs`),
  createTax: (propertyId: string, input: TaxConfigFields) => api.post<TaxConfigRecord>(`${base(propertyId)}/tax-configs`, { body: input }),
  updateTax: (propertyId: string, id: string, input: Partial<TaxConfigFields>) => api.patch<TaxConfigRecord>(`${base(propertyId)}/tax-configs/${id}`, { body: input }),
  removeTax: (propertyId: string, id: string) => api.delete<null>(`${base(propertyId)}/tax-configs/${id}`),
};

function bookingQuery(p: BookingListParams) {
  return { ...listQuery(p), view: p.view || undefined, arrivalFrom: p.arrivalFrom || undefined, arrivalTo: p.arrivalTo || undefined, departureFrom: p.departureFrom || undefined, departureTo: p.departureTo || undefined, unitTypeId: p.unitTypeId || undefined };
}

export function useBookingsList(propertyId: string, params: BookingListParams) {
  return useQuery({
    queryKey: queryKeys.bookings.list(propertyId, params),
    queryFn: ({ signal }) => api.list<BookingListItem>(`${base(propertyId)}/bookings`, { query: bookingQuery(params), signal }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function useBookingViews(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.views(propertyId), queryFn: () => bookingsApi.views(propertyId), enabled: Boolean(propertyId) });
}
export function useBooking(propertyId: string, id: string) {
  return useQuery({ queryKey: queryKeys.bookings.one(propertyId, id), queryFn: () => bookingsApi.one(propertyId, id), enabled: Boolean(propertyId && id) });
}
export function useBookingActivity(propertyId: string, id: string) {
  return useQuery({ queryKey: queryKeys.bookings.activity(propertyId, id), queryFn: () => bookingsApi.activity(propertyId, id), enabled: Boolean(propertyId && id) });
}
export function useAvailability(propertyId: string, q: { arrival: string; departure: string; adults: number; children: number; excludeBookingId?: string }, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.bookings.availability(propertyId, q),
    queryFn: () => bookingsApi.availability(propertyId, q),
    enabled: enabled && Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function useQuote(propertyId: string, input: QuoteBookingInput | null) {
  return useQuery({
    queryKey: queryKeys.bookings.quote(propertyId, input),
    queryFn: () => bookingsApi.quote(propertyId, input as QuoteBookingInput),
    enabled: Boolean(propertyId && input),
    placeholderData: keepPreviousData,
    retry: false,
  });
}
export function usePreviewChange(propertyId: string, id: string, input: ModifyBookingInput | null) {
  return useQuery({
    queryKey: ['bookings', propertyId, 'preview', id, input] as const,
    queryFn: () => bookingsApi.previewChange(propertyId, id, input as ModifyBookingInput),
    enabled: Boolean(propertyId && id && input),
    placeholderData: keepPreviousData,
    retry: false,
  });
}
export function useCancellationPreview(propertyId: string, id: string, noShow: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['bookings', propertyId, 'cancellation', id, noShow] as const,
    queryFn: () => bookingsApi.cancellationPreview(propertyId, id, noShow),
    enabled: enabled && Boolean(propertyId && id),
  });
}
export function useCalendar(propertyId: string, from: string, days: number) {
  return useQuery({
    queryKey: queryKeys.bookings.calendar(propertyId, from, days),
    queryFn: () => bookingsApi.calendar(propertyId, from, days),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
/** The front desk lists. Refreshed every minute, because several people work from them at once. */
export function useFrontDesk(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.frontDesk(propertyId), queryFn: () => bookingsApi.frontDesk(propertyId), enabled: Boolean(propertyId), refetchInterval: 60_000 });
}
export function useTaxConfigs(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.taxes(propertyId), queryFn: () => bookingsApi.taxes(propertyId), enabled: Boolean(propertyId) });
}

/** Any booking or billing change refreshes the booking lists, counts, availability, the open booking and its folio. */
export function useBookingMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => Promise.all([queryKeys.bookings.all, queryKeys.billing.all].map((queryKey) => queryClient.invalidateQueries({ queryKey }))) });
}

/** Check-in, room move and check-out also change the unit's status and the guest's stay count. Refreshes after a failure too: part of the work may be saved. */
export function useStayMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Price previews are left out: the dialog they belong to closes, and the server refuses a preview of a finished stay.
    onSettled: () =>
      Promise.all([queryKeys.bookings.all, queryKeys.billing.all, queryKeys.properties.all, queryKeys.guests.all].map((queryKey) => queryClient.invalidateQueries({ queryKey, predicate: (q) => q.queryKey[2] !== 'preview' }))),
  });
}
