/**
 * Compra de la presentación de PowerPoint del informe (Wompi).
 *
 * Es otra clase de orden en la misma tabla `payments`: mismo checkout, mismo
 * webhook y mismo historial que las pruebas. `kind` dice qué se compró y
 * `presentation_key` cubre qué evaluaciones ("12" o "12-15-20", en orden).
 * Estas órdenes no tienen `payment_items`.
 */
exports.up = async function (knex) {
  if (!(await knex.schema.hasColumn('payments', 'kind'))) {
    await knex.schema.alterTable('payments', (table) => {
      // tests | presentation
      table.string('kind', 16).notNullable().defaultTo('tests');
      table.text('presentation_key').nullable();
      table.index('presentation_key');
    });
  }
};

exports.down = async function (knex) {
  if (await knex.schema.hasColumn('payments', 'kind')) {
    await knex.schema.alterTable('payments', (table) => {
      table.dropColumn('presentation_key');
      table.dropColumn('kind');
    });
  }
};
