import { machine } from './machine.ts';
import { makePath } from './makePath.ts';
export const { sep, isAbsolute, join, resolve, basename, dirname } = makePath(machine.sep);
