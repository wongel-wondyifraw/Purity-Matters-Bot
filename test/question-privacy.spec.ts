import { describe, it, expect, vi } from 'vitest';
import type { FindOperator, Repository } from 'typeorm';
import { AnonymousQuestionsService } from '../src/features/anonymous-questions.service.js';
import type { AnonymousQuestion } from '../src/database/entities/anonymous-question.entity.js';

const SECRET_TEXT = 'Something the sender has only told the care team';

function question(fields: Partial<AnonymousQuestion>): AnonymousQuestion {
  return {
    id: 1,
    referenceNumber: 'AQ-10001',
    category: 'General Inquiry',
    question: SECRET_TEXT,
    status: 'pending',
    answer: null,
    isPublic: true,
    ...fields,
  } as AnonymousQuestion;
}

function serviceWith(rows: AnonymousQuestion[]) {
  const find = vi.fn(async (options: { where: { id: FindOperator<number> } }) => {
    const ids = options.where.id.value as unknown as number[];
    return rows.filter((row) => ids.includes(row.id));
  });
  const repo = { find } as unknown as Repository<AnonymousQuestion>;
  return { service: new AnonymousQuestionsService(repo), find };
}

describe('Question status lookup (no sign-in)', () => {
  it.each([
    ['waiting', { status: 'pending' }],
    ['archived', { status: 'archived', answer: SECRET_TEXT }],
    ['answered but not public', { status: 'answered', answer: SECRET_TEXT, isPublic: false }],
  ])('returns only the status of a question that is %s', async (_name, fields) => {
    const { service } = serviceWith([question({ id: 7, ...fields })]);
    const result = await service.getMyQuestions([7]);
    expect(result).toEqual([{ id: 7, status: fields.status }]);
    expect(JSON.stringify(result)).not.toContain(SECRET_TEXT);
  });

  it('returns a published answer in full', async () => {
    const published = question({ id: 8, status: 'answered', answer: 'A public answer' });
    const { service } = serviceWith([published]);
    expect(await service.getMyQuestions([8])).toEqual([published]);
  });

  it('ignores values that are not question numbers', async () => {
    const { service, find } = serviceWith([]);
    expect(await service.getMyQuestions(['x', -1, 0, 1.5, null, 99999999999])).toEqual([]);
    expect(find).not.toHaveBeenCalled();
  });

  it('looks up at most 100 questions at a time', async () => {
    const { service, find } = serviceWith([]);
    await service.getMyQuestions(Array.from({ length: 500 }, (_, index) => index + 1));
    expect(find.mock.calls[0][0].where.id.value).toHaveLength(100);
  });
});
