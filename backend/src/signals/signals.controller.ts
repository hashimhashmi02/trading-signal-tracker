import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { SignalsService } from './signals.service';
import { CreateSignalDto } from './dto/create-signal.dto';
import {
  SignalResponse,
  SignalStatusResponse,
} from './dto/signal-response.dto';

/**
 * Thin HTTP layer (SPEC §8). No business logic, no status mutation — delegates
 * to SignalsService. Status codes: 201 create, 200 reads, 204 delete; 400 from
 * the global ValidationPipe, 404 from the service's NotFoundException.
 */
@Controller('signals')
export class SignalsController {
  constructor(private readonly signals: SignalsService) {}

  @Post()
  create(@Body() dto: CreateSignalDto): Promise<SignalResponse> {
    return this.signals.create(dto);
  }

  @Get()
  findAll(): Promise<SignalResponse[]> {
    return this.signals.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<SignalResponse> {
    return this.signals.findOne(id);
  }

  @Get(':id/status')
  getStatus(@Param('id') id: string): Promise<SignalStatusResponse> {
    return this.signals.getStatus(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.signals.remove(id);
  }
}
