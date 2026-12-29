import { Repository } from 'typeorm';
import { AnonymousQuestion } from '../database/entities/anonymous-question.entity.js';
import type { PageRequest } from '../common/pagination.js';
export type QuestionStatus = Pick<AnonymousQuestion, 'id' | 'status'>;
export declare class AnonymousQuestionsService {
    private readonly questionRepo;
    private readonly logger;
    private published;
    private publishedLoad;
    constructor(questionRepo: Repository<AnonymousQuestion>);
    private generateRef;
    submitQuestion(data: {
        question: string;
        category?: string;
    }): Promise<AnonymousQuestion>;
    getPublicAnswered(category?: string, search?: string): Promise<AnonymousQuestion[]>;
    private getPublished;
    private loadPublished;
    private forgetPublished;
    getMyQuestions(ids: unknown[]): Promise<(AnonymousQuestion | QuestionStatus)[]>;
    getAll(): Promise<AnonymousQuestion[]>;
    getAdminPage(pageRequest: PageRequest, filters: {
        status?: string;
        search?: string;
    }): Promise<{
        items: AnonymousQuestion[];
        total: number;
        page: number;
    }>;
    findById(id: number): Promise<AnonymousQuestion | null>;
    answerQuestion(id: number, data: {
        answer: string;
        assignedCounselor?: string | null;
        isPublic?: boolean;
    }): Promise<AnonymousQuestion>;
    updateChannelPost(id: number, messageId: number): Promise<void>;
    deleteQuestion(id: number): Promise<boolean>;
}
