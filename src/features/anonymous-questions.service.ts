import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { AnonymousQuestion } from '../database/entities/anonymous-question.entity.js';
import type { PageRequest } from '../common/pagination.js';

/** What anyone may learn about a question that is not published. */
export type QuestionStatus = Pick<AnonymousQuestion, 'id' | 'status'>;

const MAX_STATUS_LOOKUPS = 100;
const MAX_QUESTION_ID = 2147483647; // largest value of the integer id column

const PUBLISHED_FRESH_MS = 30_000;
/** How long the last good list may still be shown while the database cannot be reached. */
const PUBLISHED_FALLBACK_MS = 60 * 60_000;
const PUBLISHED_WAIT_MS = 1500;

@Injectable()
export class AnonymousQuestionsService {
  private readonly logger = new Logger(AnonymousQuestionsService.name);

  private published: { answers: AnonymousQuestion[]; loadedAt: number } | null = null;
  private publishedLoad: Promise<AnonymousQuestion[]> | null = null;

  constructor(
    @InjectRepository(AnonymousQuestion)
    private readonly questionRepo: Repository<AnonymousQuestion>,
  ) {}

  private generateRef(): string {
    const num = Math.floor(10000 + Math.random() * 90000);
    return `AQ-${num}`;
  }

  async submitQuestion(data: {
    question: string;
    category?: string;
  }): Promise<AnonymousQuestion> {
    let ref = this.generateRef();
    let existing = await this.questionRepo.findOne({ where: { referenceNumber: ref } });
    while (existing) {
      ref = this.generateRef();
      existing = await this.questionRepo.findOne({ where: { referenceNumber: ref } });
    }

    const question = this.questionRepo.create({
      referenceNumber: ref,
      category: data.category?.trim() || 'General Inquiry',
      question: data.question.trim(),
      status: 'pending',
      isPublic: true,
    });

    const saved = await this.questionRepo.save(question);
    this.logger.log(`Created Anonymous Question #${saved.id} (${saved.referenceNumber}) in category "${saved.category}"`);
    return saved;
  }

  async getPublicAnswered(category?: string, search?: string): Promise<AnonymousQuestion[]> {
    let answers = await this.getPublished();

    const wantedCategory = category?.trim().toLowerCase();
    if (wantedCategory && wantedCategory !== 'all') {
      answers = answers.filter((item) => item.category?.toLowerCase() === wantedCategory);
    }

    const wantedText = search?.trim().toLowerCase();
    if (wantedText) {
      answers = answers.filter(
        (item) =>
          item.question.toLowerCase().includes(wantedText) ||
          item.answer?.toLowerCase().includes(wantedText),
      );
    }
    return answers;
  }

  /**
   * Every visitor reads the same list, so it is kept in memory. If the database is
   * slow or full, visitors get the last good list instead of an error.
   */
  private async getPublished(): Promise<AnonymousQuestion[]> {
    const saved = this.published;
    const age = saved ? Date.now() - saved.loadedAt : Infinity;
    if (saved && age < PUBLISHED_FRESH_MS) return saved.answers;

    const load = (this.publishedLoad ??= this.loadPublished());
    if (!saved || age > PUBLISHED_FALLBACK_MS) return load;

    return Promise.race([
      load.catch(() => saved.answers),
      new Promise<AnonymousQuestion[]>((resolve) => {
        setTimeout(() => resolve(saved.answers), PUBLISHED_WAIT_MS);
      }),
    ]);
  }

  private loadPublished(): Promise<AnonymousQuestion[]> {
    const load: Promise<AnonymousQuestion[]> = this.questionRepo
      .find({ where: { status: 'answered', isPublic: true }, order: { answeredAt: 'DESC' } })
      .then((answers) => {
        // Skipped if an answer was changed or deleted while this was loading.
        if (this.publishedLoad === load) this.published = { answers, loadedAt: Date.now() };
        return answers;
      })
      .finally(() => {
        if (this.publishedLoad === load) this.publishedLoad = null;
      });
    return load;
  }

  /** Call after any change to an answer, so a deleted one is not served from memory. */
  private forgetPublished(): void {
    this.published = null;
    this.publishedLoad = null;
  }

  /**
   * Status lookup for askers. It needs no sign-in and ids are easy to guess, so
   * anyone can call it for any question: only published answers include text.
   */
  async getMyQuestions(ids: unknown[]): Promise<(AnonymousQuestion | QuestionStatus)[]> {
    const validIds = [...new Set(ids.map((id) => Number(id)))]
      .filter((id) => Number.isInteger(id) && id > 0 && id <= MAX_QUESTION_ID)
      .slice(0, MAX_STATUS_LOOKUPS);
    if (validIds.length === 0) return [];

    const questions = await this.questionRepo.find({
      where: { id: In(validIds) },
      order: { createdAt: 'DESC' },
    });
    return questions.map((question) =>
      question.status === 'answered' && question.isPublic
        ? question
        : { id: question.id, status: question.status },
    );
  }

  async getAll(): Promise<AnonymousQuestion[]> {
    return this.questionRepo.find({
      order: { createdAt: 'DESC' },
    });
  }

  async getAdminPage(
    pageRequest: PageRequest,
    filters: { status?: string; search?: string },
  ): Promise<{ items: AnonymousQuestion[]; total: number; page: number }> {
    // Apply search and the page window in SQL before rows cross the API boundary.
    const query = this.questionRepo.createQueryBuilder('question');

    if (filters.status && filters.status !== 'all') {
      query.andWhere('question.status = :status', { status: filters.status });
    }

    if (filters.search?.trim()) {
      query.andWhere(
        '(question.question ILIKE :search OR question.category ILIKE :search OR question.referenceNumber ILIKE :search)',
        { search: `%${filters.search.trim()}%` },
      );
    }

    query
      .orderBy('question.createdAt', 'DESC')
      .addOrderBy('question.id', 'DESC')
      .skip((pageRequest.page - 1) * pageRequest.limit)
      .take(pageRequest.limit);

    let [items, total] = await query.getManyAndCount();
    const totalPages = Math.max(1, Math.ceil(total / pageRequest.limit));
    const page = Math.min(pageRequest.page, totalPages);
    if (page !== pageRequest.page) {
      query.skip((page - 1) * pageRequest.limit).take(pageRequest.limit);
      items = await query.getMany();
    }
    return { items, total, page };
  }

  async findById(id: number): Promise<AnonymousQuestion | null> {
    return this.questionRepo.findOne({ where: { id } });
  }

  async answerQuestion(
    id: number,
    data: {
      answer: string;
      assignedCounselor?: string | null;
      isPublic?: boolean;
    },
  ): Promise<AnonymousQuestion> {
    const question = await this.findById(id);
    if (!question) {
      throw new NotFoundException(`Question #${id} not found.`);
    }

    question.answer = data.answer.trim();
    question.status = 'answered';
    question.answeredAt = new Date();
    if (data.assignedCounselor !== undefined) {
      question.assignedCounselor = data.assignedCounselor?.trim() || null;
    }
    if (data.isPublic !== undefined) {
      question.isPublic = data.isPublic;
    }

    const saved = await this.questionRepo.save(question);
    this.forgetPublished();
    this.logger.log(`Answered Anonymous Question #${id} (${saved.referenceNumber}) by counselor "${saved.assignedCounselor || 'Admin'}"`);
    return saved;
  }

  async updateChannelPost(id: number, messageId: number): Promise<void> {
    await this.questionRepo.update(id, {
      postedToChannel: true,
      telegramMessageId: messageId,
      postedToChannelAt: new Date(),
    });
    this.logger.log(`Recorded Telegram channel broadcast for Question #${id} (Message ID: ${messageId})`);
  }

  async deleteQuestion(id: number): Promise<boolean> {
    const question = await this.findById(id);
    if (!question) return false;
    await this.questionRepo.remove(question);
    this.forgetPublished();
    this.logger.log(`Deleted Anonymous Question #${id} (${question.referenceNumber})`);
    return true;
  }
}
