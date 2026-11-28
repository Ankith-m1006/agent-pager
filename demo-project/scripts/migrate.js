// Pretend migration: touches nothing, just says which database it would change.
const arg = process.argv.find((a) => a.startsWith('--env=')) ?? '--env=dev';
const env = arg.split('=')[1];
console.log(`pretend migration: 3 changes applied to the ${env} database`);
