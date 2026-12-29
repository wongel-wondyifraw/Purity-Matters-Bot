import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { AnonymousQuestionsService } from '../src/features/anonymous-questions.service.js';
import type { AnonymousQuestion } from '../src/database/entities/anonymous-question.entity.js';

const answered = (id: number, fields: Partial<AnonymousQuestion> = {}) =>
  ({ id, status: 'answered', isPublic: true, category: 'Guilt & Shame', question: `Question ${id}`, answer: `Answer ${id}`, ...fields }) as AnonymousQuestion;

function setup(rows: AnonymousQuestion[]) {
  const repo = {
    find: vi.fn(async () => [...rows]),
    findOne: vi.fn(async ({ where }: { where: { id: number } }) => rows.find((row) => row.id === where.id) ?? null),
    remove: vi.fn(async (row: AnonymousQuestion) => rows.splice(rows.indexOf(row), 1)),
  };
  return { repo, service: new AnonymousQuestionsService(repo as unknown as Repository<AnonymousQuestion>) };
}

const ids = (answers: AnonymousQuestion[]) => answers.map((answer) => answer.id);

describe('Published answers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks the database once for many visitors', async () => {
    const { repo, service } = setup([answered(1), answered(2)]);
    await Promise.all(Array.from({ length: 20 }, () => service.getPublicAnswered()));
    expect(repo.find).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(31_000);
    await service.getPublicAnswered();
    expect(repo.find).toHaveBeenCalledTimes(2);
  });

  it('keeps showing the last good list while the database fails or hangs', async () => {
    const { repo, service } = setup([answered(1)]);
    await service.getPublicAnswered();
    await vi.advanceTimersByTimeAsync(31_000);
    repo.find.mockRejectedValueOnce(new Error('full'));
    expect(ids(await service.getPublicAnswered())).toEqual([1]);

    repo.find.mockReturnValueOnce(new Promise(() => undefined));
    const waiting = service.getPublicAnswered();
    await vi.advanceTimersByTimeAsync(1600);
    expect(ids(await waiting)).toEqual([1]);
  });

  it('reports the error when it has never loaded a list, or the list is too old', async () => {
    const { repo, service } = setup([answered(1)]);
    repo.find.mockRejectedValueOnce(new Error('full'));
    await expect(service.getPublicAnswered()).rejects.toThrow('full');
    await service.getPublicAnswered();
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    repo.find.mockRejectedValueOnce(new Error('full'));
    await expect(service.getPublicAnswered()).rejects.toThrow('full');
  });

  it('never serves a deleted answer from memory', async () => {
    const { repo, service } = setup([answered(1), answered(2)]);
    await service.getPublicAnswered();
    await vi.advanceTimersByTimeAsync(31_000);

    // A slow refresh that still contains answer 1 finishes after answer 1 was deleted.
    let finish: (rows: AnonymousQuestion[]) => void = () => undefined;
    repo.find.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const during = service.getPublicAnswered();
    await service.deleteQuestion(1);
    finish([answered(1), answered(2)]);
    await during;
    expect(ids(await service.getPublicAnswered())).toEqual([2]);
  });

  it('filters by category and text', async () => {
    const { service } = setup([answered(1), answered(2, { category: 'Prayer', answer: '100% grace' })]);
    expect(ids(await service.getPublicAnswered(' prayer '))).toEqual([2]);
    expect(ids(await service.getPublicAnswered('all', '100% GRACE'))).toEqual([2]);
    expect(ids(await service.getPublicAnswered(undefined, 'question 1'))).toEqual([1]);
  });
});
