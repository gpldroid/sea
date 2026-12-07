# SEA

A minimal Hugo site.

## Local build

Install [Hugo](https://gohugo.io/installation/) and run:

```sh
hugo --minify --gc
```

The generated website is written to `public/`.

## Continuous integration

GitHub Actions builds the site on pushes and pull requests targeting `main`, and supports manual runs. The generated `public/` directory is uploaded as the `hugo-public` workflow artifact.
