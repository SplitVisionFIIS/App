import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../../common/public.decorator';
import { MobileService, MobileSyncPayload } from './mobile.service';

@Controller('api')
export class MobileController {
  constructor(private readonly mobile: MobileService) {}

  @Public()
  @Get('health')
  health() {
    return this.mobile.health();
  }

  @Public()
  @Post('receipts/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024 * 2,
      },
    }),
  )
  uploadReceipt(@UploadedFile() file?: Express.Multer.File) {
    return this.mobile.extractReceipt(file);
  }

  @Public()
  @Post('reparto/sync')
  syncSession(@Body() body: MobileSyncPayload) {
    return this.mobile.syncSession(body);
  }

  @Public()
  @Get('reparto/join/:code')
  joinSession(@Param('code') code: string) {
    return this.mobile.joinSession(code);
  }

  @Public()
  @Post('payments/ocr-voucher')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024 * 2,
      },
    }),
  )
  ocrVoucher(
    @UploadedFile() file?: Express.Multer.File,
    @Body('expectedAmount') expectedAmount?: string,
  ) {
    return this.mobile.extractAndVerifyVoucher(file, expectedAmount);
  }

  @Public()
  @Post('payments/register-voucher')
  registerVoucher(
    @Body()
    body: {
      operationCode?: string;
      wallet?: string;
      amount?: number;
      sessionId?: string;
      imageHash?: string;
    },
  ) {
    return this.mobile.registerVerifiedVoucher(body);
  }
}
