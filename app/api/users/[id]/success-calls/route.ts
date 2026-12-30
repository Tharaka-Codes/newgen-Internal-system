import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/db/mongoose';
import { CreditPoint, Student, CallRecord } from '@/lib/db/models';
import { requireAdmin } from '@/lib/auth/permissions';
import { resolvePeriodBoundsFromParams } from '@/lib/utils/period';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    await requireAdmin();
    await connectDB();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, error: 'Invalid agent ID' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const { period, bounds } = resolvePeriodBoundsFromParams(searchParams);
    const search = (searchParams.get('search') || '').trim();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const limit = Math.min(100, parseInt(searchParams.get('limit') || '15'));

    const agentObjectId = new mongoose.Types.ObjectId(id);

    const pipeline: mongoose.PipelineStage[] = [
      { $match: { agent: agentObjectId, source: 'registration_match' } },
      {
        $lookup: {
          from: Student.collection.name,
          localField: 'referenceId',
          foreignField: '_id',
          as: 'studentDoc',
        },
      },
      {
        $addFields: {
          student: { $arrayElemAt: ['$studentDoc', 0] },
          effectiveDate: {
            $ifNull: [{ $arrayElemAt: ['$studentDoc.registrationDate', 0] }, '$createdAt'],
          },
        },
      },
      {
        $group: {
          _id: '$referenceId',
          creditPointId: { $first: '$_id' },
          amount: { $max: '$amount' },
          month: { $first: '$month' },
          createdAt: { $max: '$createdAt' },
          effectiveDate: { $max: '$effectiveDate' },
          student: { $first: '$student' },
        },
      },
    ];

    if (bounds) {
      pipeline.push({
        $match: {
          effectiveDate: { $gte: bounds.start, $lte: bounds.end },
        },
      });
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pipeline.push({
        $match: {
          $or: [
            { 'student.name': { $regex: escaped, $options: 'i' } },
            { 'student.mobileNumber': { $regex: escaped, $options: 'i' } },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: { effectiveDate: -1, createdAt: -1 } },
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          items: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        },
      }
    );

    const aggResult = await CreditPoint.aggregate(pipeline);
    const facet = aggResult[0] || { metadata: [], items: [] };
    const total: number = facet.metadata[0]?.total ?? 0;
    const rawItems: Array<{
      _id: mongoose.Types.ObjectId;
      creditPointId: mongoose.Types.ObjectId;
      amount: number;
      month: Date;
      createdAt: Date;
      effectiveDate: Date;
      student?: {
        _id: mongoose.Types.ObjectId;
        name: string;
        mobileNumber: string;
        grade: string;
        medium?: string;
        registrationDate?: Date;
        status?: string;
      };
    }> = facet.items || [];

    // Enrich with the agent's matching CallRecord (outcome, target month, logged date)
    const mobileNumbers = Array.from(
      new Set(rawItems.map((i) => i.student?.mobileNumber).filter((m): m is string => Boolean(m)))
    );

    const callRecords = mobileNumbers.length
      ? await CallRecord.find({
          agent: agentObjectId,
          mobileNumber: { $in: mobileNumbers },
        })
          .sort({ month: -1, createdAt: -1 })
          .lean()
      : [];

    const items = rawItems.map((item) => {
      const mobile = item.student?.mobileNumber || '';
      const grade = item.student?.grade || '';

      // Prefer exact grade match, otherwise most recent call for that mobile number
      const matchedCall =
        callRecords.find((c) => c.mobileNumber === mobile && c.grade === grade) ||
        callRecords.find((c) => c.mobileNumber === mobile) ||
        null;

      return {
        _id: String(item.creditPointId || item._id),
        studentId: String(item._id),
        studentName: item.student?.name || 'Deleted Student',
        mobileNumber: mobile || matchedCall?.mobileNumber || '—',
        grade: grade || matchedCall?.grade || '—',
        medium: item.student?.medium || null,
        pointsAwarded: item.amount ?? 0,
        registeredAt: item.effectiveDate,
        callOutcome: matchedCall?.outcome || null,
        callMonth: matchedCall?.month || item.month,
        callLoggedAt: matchedCall?.createdAt || null,
        callNotes: matchedCall?.notes || null,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        period,
        items,
        total,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch success calls';
    return NextResponse.json({ success: false, error: message }, { status: 403 });
  }
}
