import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { AuthModule } from '../auth/auth.module';
import { CredentialsController } from './credentials.controller';
import { CredentialsService } from './credentials.service';
import { CryptoService } from './crypto.service';

@Module({
  imports: [AppConfigModule, AuthModule],
  providers: [CredentialsService, CryptoService],
  controllers: [CredentialsController],
  exports: [CredentialsService, CryptoService],
})
export class CredentialsModule {}
