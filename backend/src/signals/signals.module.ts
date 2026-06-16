import { Module } from '@nestjs/common';
import { BinanceModule } from '../binance/binance.module';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';

@Module({
  imports: [BinanceModule],
  controllers: [SignalsController],
  providers: [SignalsService],
})
export class SignalsModule {}
