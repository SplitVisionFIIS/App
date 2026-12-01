import { Module } from '@nestjs/common';
import { OcrModule } from '../ocr/ocr.module';
import { MobileController } from './mobile.controller';
import { MobileService } from './mobile.service';

@Module({
  imports: [OcrModule],
  controllers: [MobileController],
  providers: [MobileService],
})
export class MobileModule {}
