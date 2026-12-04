import { generateEntityId } from '@folio/shared';
import { BeforeInsert, PrimaryColumn } from 'typeorm';

export abstract class BaseEntity {
  @PrimaryColumn('uuid', { default: () => 'uuidv7()' })
  id: string;

  @BeforeInsert()
  generateId() {
    if (!this.id) this.id = generateEntityId();
  }
}
