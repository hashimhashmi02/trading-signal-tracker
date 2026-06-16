import { Transform } from 'class-transformer';
import { IsEnum, IsISO8601, IsNotEmpty, IsString } from 'class-validator';
import { Direction } from '@prisma/client';
import {
  IsAfterEntryTime,
  IsPositiveDecimal,
  IsValidStopLoss,
  IsValidTargetPrice,
  IsWithinEntryWindow,
} from '../validators/direction-rules.validator';

/**
 * Create payload for a trading signal (SPEC §8). Prices are decimal *strings*
 * to avoid float loss; times are ISO-8601. Symbol is normalized to uppercase
 * before validation & storage.
 */
export class CreateSignalDto {
  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  symbol!: string;

  @IsEnum(Direction, { message: 'direction must be one of: BUY, SELL' })
  direction!: Direction;

  @IsPositiveDecimal()
  entryPrice!: string;

  @IsPositiveDecimal()
  @IsValidStopLoss()
  stopLoss!: string;

  @IsPositiveDecimal()
  @IsValidTargetPrice()
  targetPrice!: string;

  @IsISO8601()
  @IsWithinEntryWindow()
  entryTime!: string;

  @IsISO8601()
  @IsAfterEntryTime()
  expiryTime!: string;
}
