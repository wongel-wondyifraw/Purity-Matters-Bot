import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, ILike } from 'typeorm';
import { AnonymousQuestion } from '../database/entities/anonymous-question.entity.js';
import type { PageRequest } from '../common/pagination.js';

/** What anyone may learn about a question that is not published. */
export type QuestionStatus = Pick<AnonymousQuestion, 'id' | 'status'>;

const MAX_STATUS_LOOKUPS = 100;
const MAX_QUESTION_ID = 2147483647; // largest value of the integer id column

@Injectable()
export class AnonymousQuestionsService {
  private readonly logger = new Logger(AnonymousQuestionsService.name);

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
    const qb = this.questionRepo
      .createQueryBuilder('q')
      .where('q.status = :status', { status: 'answered' })
      .andWhere('q.isPublic = :isPublic', { isPublic: true });

    if (category && category !== 'all' && category.trim().length > 0) {
      qb.andWhere('LOWER(q.category) = LOWER(:category)', { category: category.trim() });
    }

    if (search && search.trim().length > 0) {
      qb.andWhere('(LOWER(q.question) LIKE :search OR LOWER(q.answer) LIKE :search)', {
        search: `%${search.trim().toLowerCase()}%`,
      });
    }

    qb.orderBy('q.answeredAt', 'DESC');
    return qb.getMany();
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
    this.logger.log(`Deleted Anonymous Question #${id} (${question.referenceNumber})`);
    return true;
  }
}
