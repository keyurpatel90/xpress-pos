import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, fail, readJson, requireUser } from '@/lib/auth';
import { askQuestion } from '@/lib/reports/ask';
import { assertReportsEnabled } from '@/lib/reports/service';

export const dynamic = 'force-dynamic';

const AskSchema = z.object({
  question: z.string().min(3).max(400),
  kind: z.enum(['ask', 'summary']).optional(),
  preset: z.string().max(20).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
});

export async function POST(request: Request) {
  try {
    const { sb, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const raw = await readJson(request, 8 * 1024);
    const parsed = AskSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, 'Ask a question between 3 and 400 characters.');
    const input = parsed.data;
    const question = input.kind === 'summary' ? 'Give me a complete business summary' : input.question;
    const answer = await askQuestion(sb, profile, {
      question,
      preset: input.preset ?? null,
      from: input.from ?? null,
      to: input.to ?? null,
    });
    return NextResponse.json(answer);
  } catch (error) {
    return fail(error);
  }
}
