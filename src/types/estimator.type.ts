/**
 * What the text estimate was obtained with: the AST (the TypeScript JS API of any line) or
 * the regex. The numbers of different estimators on one file are not comparable: the regex does not
 * see tables, and a "fact / estimate" pair of one would calibrate the other.
 */
export type Estimator = 'ast' | 'regex';
