import { Module } from '@nestjs/common';
import { TurnProcessor } from './turn.processor.js';
import { AgentService } from './agent.service.js';
import { LlmService } from './llm/llm.service.js';
import { ToolExecutor } from './tools.js';
import { AssistantController } from './assistant.controller.js';

@Module({ controllers: [AssistantController], providers: [TurnProcessor, AgentService, LlmService, ToolExecutor], exports: [AgentService, LlmService] })
export class AssistantModule {}
