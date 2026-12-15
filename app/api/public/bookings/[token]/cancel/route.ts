import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { bookingErrorResponse, cancelBooking } from '@/lib/bookings/service';

export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isUuid(token)) return NextResponse.json({ error: { code: 'booking_not_found', message: 'Booking not found.' } }, { status: 404 });
  const body = await readJson(req);
  try {
    const booking = await cancelBooking(token, body?.reason);
    return NextResponse.json({ booking: { id: booking.id, status: booking.status } });
  } catch (err) {
    const { status, body: errorBody } = bookingErrorResponse(err);
    return NextResponse.json(errorBody, { status });
  }
}
