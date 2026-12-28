declare module "*?url" {
    const url: string;
    export default url;
}
declare module "java-random" {
    export default class JavaRandom {
        constructor(seed?: number);
        nextInt(bound?: number): number;
        [method: string]: any;
    }
}
