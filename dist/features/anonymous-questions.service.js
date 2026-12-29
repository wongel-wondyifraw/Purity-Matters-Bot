var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AnonymousQuestionsService_1;
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { AnonymousQuestion } from '../database/entities/anonymous-question.entity.js';
const MAX_STATUS_LOOKUPS = 100;
const MAX_QUESTION_ID = 2147483647;
const PUBLISHED_FRESH_MS = 30_000;
const PUBLISHED_FALLBACK_MS = 60 * 60_000;
const PUBLISHED_WAIT_MS = 1500;
let AnonymousQuestionsService = AnonymousQuestionsService_1 = class AnonymousQuestionsService {
    questionRepo;
    logger = new Logger(AnonymousQuestionsService_1.name);
    published = null;
    publishedLoad = null;
    constructor(questionRepo) {
        this.questionRepo = questionRepo;
    }
    generateRef() {
        const num = Math.floor(10000 + Math.random() * 90000);
        return `AQ-${num}`;
    }
    async submitQuestion(data) {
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
    async getPublicAnswered(category, search) {
        let answers = await this.getPublished();
        const wantedCategory = category?.trim().toLowerCase();
        if (wantedCategory && wantedCategory !== 'all') {
            answers = answers.filter((item) => item.category?.toLowerCase() === wantedCategory);
        }
        const wantedText = search?.trim().toLowerCase();
        if (wantedText) {
            answers = answers.filter((item) => item.question.toLowerCase().includes(wantedText) ||
                item.answer?.toLowerCase().includes(wantedText));
        }
        return answers;
    }
    async getPublished() {
        const saved = this.published;
        const age = saved ? Date.now() - saved.loadedAt : Infinity;
        if (saved && age < PUBLISHED_FRESH_MS)
            return saved.answers;
        const load = (this.publishedLoad ??= this.loadPublished());
        if (!saved || age > PUBLISHED_FALLBACK_MS)
            return load;
        return Promise.race([
            load.catch(() => saved.answers),
            new Promise((resolve) => {
                setTimeout(() => resolve(saved.answers), PUBLISHED_WAIT_MS);
            }),
        ]);
    }
    loadPublished() {
        const load = this.questionRepo
            .find({ where: { status: 'answered', isPublic: true }, order: { answeredAt: 'DESC' } })
            .then((answers) => {
            if (this.publishedLoad === load)
                this.published = { answers, loadedAt: Date.now() };
            return answers;
        })
            .finally(() => {
            if (this.publishedLoad === load)
                this.publishedLoad = null;
        });
        return load;
    }
    forgetPublished() {
        this.published = null;
        this.publishedLoad = null;
    }
    async getMyQuestions(ids) {
        const validIds = [...new Set(ids.map((id) => Number(id)))]
            .filter((id) => Number.isInteger(id) && id > 0 && id <= MAX_QUESTION_ID)
            .slice(0, MAX_STATUS_LOOKUPS);
        if (validIds.length === 0)
            return [];
        const questions = await this.questionRepo.find({
            where: { id: In(validIds) },
            order: { createdAt: 'DESC' },
        });
        return questions.map((question) => question.status === 'answered' && question.isPublic
            ? question
            : { id: question.id, status: question.status });
    }
    async getAll() {
        return this.questionRepo.find({
            order: { createdAt: 'DESC' },
        });
    }
    async getAdminPage(pageRequest, filters) {
        const query = this.questionRepo.createQueryBuilder('question');
        if (filters.status && filters.status !== 'all') {
            query.andWhere('question.status = :status', { status: filters.status });
        }
        if (filters.search?.trim()) {
            query.andWhere('(question.question ILIKE :search OR question.category ILIKE :search OR question.referenceNumber ILIKE :search)', { search: `%${filters.search.trim()}%` });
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
    async findById(id) {
        return this.questionRepo.findOne({ where: { id } });
    }
    async answerQuestion(id, data) {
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
    async updateChannelPost(id, messageId) {
        await this.questionRepo.update(id, {
            postedToChannel: true,
            telegramMessageId: messageId,
            postedToChannelAt: new Date(),
        });
        this.logger.log(`Recorded Telegram channel broadcast for Question #${id} (Message ID: ${messageId})`);
    }
    async deleteQuestion(id) {
        const question = await this.findById(id);
        if (!question)
            return false;
        await this.questionRepo.remove(question);
        this.forgetPublished();
        this.logger.log(`Deleted Anonymous Question #${id} (${question.referenceNumber})`);
        return true;
    }
};
AnonymousQuestionsService = AnonymousQuestionsService_1 = __decorate([
    Injectable(),
    __param(0, InjectRepository(AnonymousQuestion)),
    __metadata("design:paramtypes", [Repository])
], AnonymousQuestionsService);
export { AnonymousQuestionsService };
//# sourceMappingURL=anonymous-questions.service.js.map