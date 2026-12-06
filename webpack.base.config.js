'use strict';

const webpack = require('webpack');

module.exports = {
  module: {
    rules: [
      {
        test: /\.js$/,
        include: [
          /\/mongoose\//i,
          /\/kareem\//i
        ],
        loader: 'babel-loader',
        options: {
          presets: [['@babel/preset-env', { targets: { ie: '11' } }]]
        }
      }
    ]
  },
  resolve: {
    fallback: { assert: require.resolve('assert/'), buffer: require.resolve('buffer/'), dns: false, fs: false, module: false, net: false, tls: false, util: require.resolve('util/') }
  },
  plugins: [new webpack.ProvidePlugin({ Buffer: ['buffer', 'Buffer'], process: 'process/browser' })],
  target: ['web', 'es5'],
  mode: 'production'
};