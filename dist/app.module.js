var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import pg from 'pg';
import configuration from './config/configuration.js';
import { PatientPool } from './database/patient-pool.js';
import { Client } from './database/entities/client.entity.js';
import { CounselingRequest } from './database/entities/counseling-request.entity.js';
import { InnerHealingRequest } from './database/entities/inner-healing-request.entity.js';
import { CourseProgress } from './database/entities/course-progress.entity.js';
import { ResourcePurchase } from './database/entities/resource-purchase.entity.js';
import { Resource } from './database/entities/resource.entity.js';
import { PhysicalBookOrder } from './database/entities/physical-book-order.entity.js';
import { User } from './database/entities/user.entity.js';
import { AnonymousQuestion } from './database/entities/anonymous-question.entity.js';
import { PaymentSetting } from './database/entities/payment-setting.entity.js';
import { ResourceOrder } from './database/entities/resource-order.entity.js';
import { Donation } from './database/entities/donation.entity.js';
import { Course } from './database/entities/course.entity.js';
import { CourseModule } from './database/entities/course-module.entity.js';
import { CourseSection } from './database/entities/course-section.entity.js';
import { CourseMaterial } from './database/entities/course-material.entity.js';
import { CourseEnrollment } from './database/entities/course-enrollment.entity.js';
import { ClientsModule } from './clients/clients.module.js';
import { FeaturesModule } from './features/features.module.js';
import { BotModule } from './bot/bot.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
let AppModule = class AppModule {
};
AppModule = __decorate([
    Module({
        imports: [
            ConfigModule.forRoot({
                isGlobal: true,
                load: [configuration],
            }),
            TypeOrmModule.forRootAsync({
                imports: [ConfigModule],
                inject: [ConfigService],
                useFactory: (configService) => ({
                    type: 'postgres',
                    host: configService.get('database.host'),
                    port: configService.get('database.port'),
                    username: configService.get('database.username'),
                    password: configService.get('database.password'),
                    database: configService.get('database.database'),
                    entities: [
                        Client,
                        CounselingRequest,
                        InnerHealingRequest,
                        CourseProgress,
                        ResourcePurchase,
                        Resource,
                        PhysicalBookOrder,
                        User,
                        AnonymousQuestion,
                        PaymentSetting,
                        ResourceOrder,
                        Donation,
                        Course,
                        CourseModule,
                        CourseSection,
                        CourseMaterial,
                        CourseEnrollment,
                    ],
                    synchronize: configService.get('database.synchronize'),
                    logging: configService.get('database.logging'),
                    ssl: configService.get('database.ssl'),
                    poolSize: configService.get('database.poolSize'),
                    connectTimeoutMS: 10000,
                    applicationName: 'purity-matters-bot',
                    driver: { ...pg, Pool: PatientPool },
                    extra: { min: 1 },
                }),
            }),
            ClientsModule,
            FeaturesModule,
            BotModule,
            AdminModule,
            AuthModule,
        ],
        controllers: [AppController],
        providers: [AppService],
    })
], AppModule);
export { AppModule };
//# sourceMappingURL=app.module.js.map