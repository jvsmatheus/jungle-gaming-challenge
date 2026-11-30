import { Injectable, type CanActivate } from "@nestjs/common";

@Injectable()
export class AuthGuard implements CanActivate {
  canActivate(): boolean {
    // Ponto de extensão para autenticação externa; o desafio não exige autenticação efetiva.
    return true;
  }
}
