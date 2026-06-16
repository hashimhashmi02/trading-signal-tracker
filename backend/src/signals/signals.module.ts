import { Module } from '@nestjs/common';
import { BinanceModule } from '../binance/binance.module';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';
import { SignalEvaluatorService } from './evaluator/signal-evaluator.service';

@Module({
  imports: [BinanceModule],
  controllers: [SignalsController],
  providers: [SignalsService, SignalEvaluatorService],
})
export class SignalsModule {}
